import { useState, useEffect, useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { deriveEntitlements, type Profile, type SubscriptionPause } from './profiles';
import { QUERY_KEYS, useProfile } from './queries';
import type { BillingInterval } from './pricing';
import type { CancelReason, PauseMonths } from './cancellations';

export type Plan = 'free' | 'pro' | 'lifetime';

export type AnnualRenewalTerms = { date: string; amount: number };
type LastPayment = { id: string; confirmed_at: string | null };
/** Незавершённый возврат: для какого периода и карты его запросили. */
type PendingRefund = { refund_claimed_expiry: string | null; refund_claimed_mandate: string | null };
type RefundState = { payment: LastPayment | null; pending: PendingRefund[] };

const instant = (value: string | null) => (value ? Date.parse(value) : null);

/**
 * Касается ли незавершённый возврат текущей подписки — то же условие, что на сервере
 * (claim_customer_refund, claim_billing_attempt). Возврат прошлой подписки, зависший на разборе
 * или отмеченный вручную, автосписаний не останавливает и новый возврат не запрещает.
 */
function hasCurrentRefund(pending: PendingRefund[], profile: Profile | null | undefined): boolean {
  if (!profile) return false;
  return pending.some(refund => refund.refund_claimed_mandate === profile.recurring_inv_id
    && instant(refund.refund_claimed_expiry) === instant(profile.plan_expires_at));
}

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
  /** По текущей подписке возврат запрошен, но ещё не завершён: списаний не будет, новый возврат не предлагаем. */
  refundInProgress: boolean;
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
  handleCancel: (reason: CancelReason | null, comment: string) => Promise<void>;
  handleResume: () => Promise<boolean>;
  pause: SubscriptionPause | null;
  /** Что сказать после отмены, когда оплаченного периода уже нет и экран просто стал бесплатным. */
  cancelNotice: string | null;
  handlePause: (months: PauseMonths, reason: CancelReason, comment: string) => Promise<void>;
  /** Вернуться из паузы раньше. null — вышло, иначе причина сбоя (она же в cancelError). */
  handlePauseEnd: () => Promise<string | null>;
}

export function useSubscription(userId: string | undefined, fetchPayments: boolean): UseSubscriptionResult {
  const queryClient = useQueryClient();
  const { data: profile } = useProfile(userId);
  const ent = useMemo(() => deriveEntitlements(profile), [profile]);
  const planLoaded = profile !== undefined;
  const profileKey = userId ? QUERY_KEYS.profile(userId) : null;
  /** Единственный путь обновления состояния подписки: правим кэш профиля, всё остальное выводится из него. */
  const patchProfile = useCallback((patch: Partial<Profile>) => {
    if (!profileKey) return;
    queryClient.setQueryData<Profile | null | undefined>(profileKey, p => (p ? { ...p, ...patch } : p));
  }, [queryClient, profileKey]);
  const refreshProfile = useCallback(async () => {
    if (!profileKey) return;
    try { await queryClient.invalidateQueries({ queryKey: profileKey }); }
    catch (e) { console.error('[useSubscription] profile refresh failed:', e); }
  }, [queryClient, profileKey]);
  const [annualRenewalLoading, setAnnualRenewalLoading] = useState(false);
  const [annualRenewalError, setAnnualRenewalError] = useState<string | null>(null);
  const [refundState, setRefundState] = useState<RefundState>({ payment: null, pending: [] });
  // Сервер только что принял заявку: статус нужен сразу, не дожидаясь повторного чтения.
  const [refundStarted, setRefundStarted] = useState(false);
  const refundInProgress = refundStarted || hasCurrentRefund(refundState.pending, profile);
  const lastProPayment = refundInProgress ? null : refundState.payment;
  const forgetPayment = () => setRefundState(state => ({ ...state, payment: null }));

  const [refundLoading, setRefundLoading] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundNotice, setRefundNotice] = useState<string | null>(null);
  const [refundDone, setRefundDone] = useState(false);
  const [refundPayment, setRefundPayment] = useState<LastPayment | null>(null);

  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);

  /**
   * Что показать в блоке возврата. Пока возврат по текущей подписке не завершён (refunded_at есть,
   * refund_finalized_at нет), сервер отклоняет любой другой возврат (refund_payment_changed),
   * поэтому кнопку для следующего, более старого платежа не показываем.
   */
  const fetchRefundState = useCallback(async (): Promise<RefundState> => {
    if (!userId) return { payment: null, pending: [] };
    const [{ data: pending }, { data: payment }] = await Promise.all([
      supabase.from('payments')
        .select('refund_claimed_expiry, refund_claimed_mandate')
        .eq('user_id', userId)
        .not('refunded_at', 'is', null)
        .is('refund_finalized_at', null)
        .is('duplicate_reason', null),
      supabase.from('payments')
        .select('id, confirmed_at')
        .eq('user_id', userId)
        .in('plan', ['pro', 'pro_annual'])
        .not('confirmed_at', 'is', null)
        .is('refunded_at', null)
        .is('duplicate_reason', null)
        .order('confirmed_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    return { payment, pending: pending ?? [] };
  }, [userId]);

  useEffect(() => {
    if (!fetchPayments) return;
    let mounted = true;
    void fetchRefundState().then(state => { if (mounted) setRefundState(state); });
    return () => { mounted = false; };
  }, [fetchPayments, fetchRefundState]);

  const handleRefund = async () => {
    if (!userId || !refundPayment || refundLoading) return;
    setRefundLoading(true);
    setRefundError(null);
    setRefundNotice(null);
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
          const [state] = await Promise.all([fetchRefundState(), refreshProfile()]);
          setRefundState(state);
          // Пока идёт прежний возврат, вместо ошибки покажем статус «Возврат обрабатывается».
          // Вместе с платежом мог измениться и профиль (прошло продление), сверяем со свежим.
          const fresh = profileKey ? queryClient.getQueryData<Profile>(profileKey) : undefined;
          if (hasCurrentRefund(state.pending, fresh ?? profile)) return;
          throw new Error('Доступный для возврата платёж изменился. Откройте подтверждение ещё раз.');
        }
        if (errCode === 'refund_not_eligible') throw new Error('Автоматический возврат недоступен. Для рассмотрения заявления напишите в поддержку: support@avtorstudio.com.');
        if (errCode === 'lifetime_non_refundable') throw new Error('Автоматический возврат Lifetime недоступен. Напишите в поддержку: support@avtorstudio.com.');
        if (errCode === 'refund_balance_insufficient') throw new Error('Сейчас оформить возврат не получилось по техническим причинам. Мы уже получили уведомление и всё исправим. Попробуйте ещё раз завтра или напишите в поддержку.');
        if (errCode === 'refund_already_processing') {
          setRefundStarted(true);
          throw new Error('Возврат по этому платежу уже обрабатывается.');
        }
        if (errCode === 'refund_already_created' || errCode === 'refund_needs_review') {
          forgetPayment();
          if (detail.renewal_stopped) patchProfile({ cancel_at_period_end: true });
          await refreshProfile();
          const renewal = detail.renewal_stopped ? ' Автопродление отключено.' : '';
          throw new Error('Возврат по этому платежу проверяется.' + renewal);
        }
        throw new Error('Ошибка оформления возврата. Обратитесь в поддержку.');
      }
      if (!data?.success) throw new Error('Не удалось подтвердить запрос возврата.');
      // Пока Робокасса не завершила возврат, экран показывает статус «Возврат обрабатывается».
      if (data.status === 'processing') setRefundStarted(true);
      else if (data.profile_updated === false) setRefundNotice('Возврат подтверждён. Остаток подписки проверяется.');

      if (data.plan && data.profile_updated !== false) {
        patchProfile({
          plan: data.plan,
          plan_expires_at: data.plan_expires_at ?? null,
          ...(data.plan !== 'lifetime' && {
            recurring_inv_id: null, grandfathered: false, cancel_at_period_end: false, renewal_pending: false,
          }),
        });
      }
      if (data.renewal_stopped) patchProfile({ cancel_at_period_end: true });
      forgetPayment();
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
    const renewalAt = terms?.date ?? ent.planExpiresAt;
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
          await refreshProfile();
          throw new Error('Условия продления изменились. Проверьте дату и сумму перехода.');
        }
      }
      if (error || !data) throw new Error('Не удалось изменить период продления. Попробуйте ещё раз.');
      patchProfile(data.status === 'scheduled'
        ? { annual_renewal_at: data.renewal_at, annual_renewal_amount: data.amount }
        : { annual_renewal_at: null, annual_renewal_amount: null });
      void refreshProfile();
      return true;
    } catch (e) {
      setAnnualRenewalError(e instanceof Error ? e.message : 'Не удалось изменить период продления.');
      return false;
    } finally {
      setAnnualRenewalLoading(false);
    }
  };

  /** true — сервер подтвердил переключение. Вызывающему нужен исход, а не только setState. */
  const invokeCancelToggle = async (resume: boolean, body?: { reason: CancelReason | null; comment: string }): Promise<boolean> => {
    setCancelLoading(true);
    setCancelError(null);
    try {
      const url = resume ? 'cancel-subscription?resume=true' : 'cancel-subscription';
      const { data, error } = await supabase.functions.invoke(url, body ? { body } : undefined);
      if (error) {
        let errCode: string | undefined;
        try { errCode = ((await (error as unknown as { context: Response }).context.json()) as { error?: string }).error; } catch { /* ignore */ }
        if (errCode === 'no_recurring') throw new Error('У вашей подписки нет автопродления.');
        if (errCode === 'period_ended') {
          await refreshProfile();
          throw new Error('Оплаченный период уже закончился. Оформите Pro заново.');
        }
        throw new Error(resume ? 'Не удалось возобновить подписку.' : 'Не удалось отменить подписку.');
      }
      const expiresAt = (data as { expires_at?: string })?.expires_at ?? null;
      patchProfile({
        cancel_at_period_end: !resume,
        ...(!resume && { annual_renewal_at: null, annual_renewal_amount: null, renewal_pending: false, paused_until: null }),
        ...(expiresAt && { plan_expires_at: expiresAt }),
      });
      void refreshProfile();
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
  const handleCancel = async (reason: CancelReason | null, comment: string) => {
    const ended = !!ent.planExpiresAt && Date.parse(ent.planExpiresAt) <= Date.now();
    const done = await invokeCancelToggle(false, { reason, comment: comment.trim().slice(0, 2000) });
    if (done && ended) setCancelNotice('Подписка отменена, списаний не будет.');
  };

  const handleResume = () => invokeCancelToggle(true);

  /** months 0 — вернуться из паузы. PUT, а не POST: прежняя функция на POST отменила бы подписку. */
  const invokePause = async (months: PauseMonths | 0, extra?: { reason: CancelReason; comment: string }): Promise<string | null> => {
    setCancelLoading(true);
    setCancelError(null);
    try {
      const { data, error } = await supabase.functions.invoke<{ paused_until: string | null }>(
        'cancel-subscription', { method: 'PUT', body: { months, ...extra } },
      );
      if (error || !data) {
        let errCode: string | undefined;
        try { errCode = ((await (error as unknown as { context: Response }).context.json()) as { error?: string }).error; } catch { /* ignore */ }
        if (errCode === 'renewal_started') {
          throw new Error('Списание за следующий период уже началось, поставить на паузу нельзя. Отменить подписку можно как обычно.');
        }
        if (errCode === 'not_eligible' || errCode === 'not_paused') {
          await refreshProfile();
          throw new Error(months === 0 ? 'Паузы уже нет.' : 'Сейчас поставить подписку на паузу нельзя.');
        }
        throw new Error(months === 0 ? 'Не удалось снять паузу. Попробуйте ещё раз.' : 'Не удалось поставить на паузу. Попробуйте ещё раз.');
      }
      patchProfile({
        paused_until: data.paused_until,
        ...(months !== 0 && { annual_renewal_at: null, annual_renewal_amount: null, billing_attempts: 0 }),
      });
      void refreshProfile();
      return null;
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Ошибка';
      setCancelError(message);
      return message;
    } finally {
      setCancelLoading(false);
      setCancelConfirmOpen(false);
    }
  };

  const handlePause = async (months: PauseMonths, reason: CancelReason, comment: string) => {
    await invokePause(months, { reason, comment: comment.trim().slice(0, 2000) });
  };
  const handlePauseEnd = () => invokePause(0);

  return {
    plan: ent.plan, planExpiresAt: ent.planExpiresAt, planInterval: ent.planInterval,
    annualRenewalAt: ent.annualRenewal?.date ?? null, annualRenewalAmount: ent.annualRenewal?.amount ?? null,
    annualRenewalLoading, annualRenewalError, handleAnnualRenewal,
    isTrial: ent.isTrial, trialEndsAt: ent.trialEndsAt, grandfathered: ent.grandfathered, hasRecurring: ent.hasRecurring,
    cancelAtPeriodEnd: ent.cancelAtPeriodEnd, renewalFailed: ent.renewalFailed, renewalPending: ent.renewalPending, planLoaded,
    lastProPayment, refundInProgress, refundLoading, refundError, refundNotice, refundDone,
    refundPayment,
    openRefundConfirm: setRefundPayment, closeRefundConfirm: () => setRefundPayment(null), handleRefund,
    cancelLoading, cancelError, cancelConfirmOpen, setCancelConfirmOpen,
    handleCancel, handleResume,
    pause: ent.pause, cancelNotice, handlePause, handlePauseEnd,
  };
}

import { supabase } from './supabase';
import { hasPaidSubscription, type PlanFields } from './profiles';
import { isGrandfatheringActive, proPrice, type BillingInterval } from './pricing';

export type CheckoutPlan = 'pro' | 'pro_annual' | 'lifetime';

/** Ключ sessionStorage: согласие на рекуррент, данное на лендинге до регистрации (значение = план). */
export const PENDING_CONSENT_KEY = 'pending_recurring_consent';

export function isCheckoutPlan(value: unknown): value is CheckoutPlan {
  return value === 'pro' || value === 'pro_annual' || value === 'lifetime';
}

/** Pro (месяц/год) — подписка с автопродлением: перед оплатой обязателен чекбокс согласия. */
export function isRecurringPlan(plan: CheckoutPlan): plan is 'pro' | 'pro_annual' {
  return plan === 'pro' || plan === 'pro_annual';
}

const MESSAGES: Record<string, string> = {
  already_lifetime: 'У вас уже Lifetime — подписка не нужна.',
  already_pro: 'Подписка Pro уже активна.',
  renewal_pending: 'Проверяем автосписание. Оплата будет доступна после сверки.',
  lifetime_sold_out: 'Места Lifetime закончились.',
  payments_disabled: 'Оплата временно недоступна. Попробуйте позже.',
  consent_required: 'Подтвердите согласие на автоматические списания.',
};

/** Конец периода, начатого в from: как timestamptz + interval в Postgres (31 января + месяц = 28 февраля). */
function addBillingPeriod(from: Date, interval: BillingInterval): Date {
  const end = new Date(from);
  end.setUTCMonth(end.getUTCMonth() + (interval === 'annual' ? 12 : 1), 1);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(from.getUTCDate(), lastDay));
  return end;
}

/**
 * Что спишет Робокасса и что даст оплата Pro в момент now. Зеркалит сервер, менять вместе с ним:
 * amount — create-payment-url (ранняя цена: окно или grandfathered у числящейся Pro);
 * until — activate_payment (от конца действующей Pro, иначе с момента оплаты: пробные дни не добавляются);
 * nextAmount — billing-scheduler (цена по profiles.grandfathered), списывается в день until по Москве.
 */
export function proPurchaseTerms(
  profile: (PlanFields & { grandfathered?: boolean }) | null | undefined,
  interval: BillingInterval,
  now: Date = new Date(),
): { amount: number; nextAmount: number; until: Date } {
  const inWindow = isGrandfatheringActive(now);
  const kept = profile?.grandfathered === true;
  const running = profile?.plan === 'pro' && profile.plan_expires_at ? new Date(profile.plan_expires_at) : null;
  return {
    amount: proPrice(interval, inWindow || (kept && profile?.plan === 'pro')),
    nextAmount: proPrice(interval, inWindow || kept),
    until: addBillingPeriod(running && running > now ? running : now, interval),
  };
}

class CheckoutError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'CheckoutError';
  }
}

export function checkCheckoutPlan(plan: CheckoutPlan, profile: PlanFields | null): void {
  if (profile?.renewal_pending) throw new CheckoutError('renewal_pending', MESSAGES.renewal_pending);
  if (profile?.plan === 'lifetime') throw new CheckoutError('already_lifetime', MESSAGES.already_lifetime);
  if (plan !== 'lifetime' && hasPaidSubscription(profile)) {
    throw new CheckoutError('already_pro', MESSAGES.already_pro);
  }
}

async function errorCode(error: unknown): Promise<string> {
  if (typeof error !== 'object' || error === null || !('context' in error)) return 'unknown';
  const ctx = error.context;
  if (!(ctx instanceof Response)) return 'unknown';
  try {
    const body: unknown = await ctx.json();
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') return body.error;
  } catch { /* не JSON */ }
  return 'unknown';
}

/**
 * Ссылка оплаты Робокассы. consent — пользователь отметил согласие на автоматические
 * списания; сервер сам записывает его в recurring_consents (IP, UA, версия текста).
 * Без согласия Pro-подписка не оформляется (400 consent_required).
 */
export async function startCheckout(plan: CheckoutPlan, consent: boolean): Promise<string> {
  const { data, error } = await supabase.functions.invoke('create-payment-url', {
    body: { plan, consent },
  });
  if (error) {
    const code = await errorCode(error);
    throw new CheckoutError(code, MESSAGES[code] ?? 'Не удалось перейти к оплате. Попробуйте ещё раз.');
  }
  const url: unknown = typeof data === 'object' && data !== null && 'url' in data ? data.url : null;
  if (typeof url !== 'string') throw new CheckoutError('no_url', 'Не удалось получить ссылку на оплату.');
  return url;
}

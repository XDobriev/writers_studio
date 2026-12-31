import { useState, useEffect } from 'react';
import { proPurchaseTerms, startCheckout } from '../lib/checkout';
import { getLifetimeSlotsRemaining, hasPaidSubscription, isTrialActive } from '../lib/profiles';
import { useAuth } from '../lib/auth';
import { useProfile } from '../lib/queries';
import { useFeatureFlag } from '../lib/useFeatureFlag';
import { toUserMessage } from '../lib/errors';
import { Dialog } from './Dialog';
import { BillingIntervalToggle } from './BillingIntervalToggle';
import { RecurringConsent } from './RecurringConsent';
import type { BillingInterval } from '../lib/pricing';
import { LIFETIME_PRICE, formatRub, lifetimeSlotsLeft, planKeyFor, proPrice } from '../lib/pricing';

const PRO_FEATURES = [
  'Безлимитное количество книг',
  'Экспорт DOCX, ePub и FB2',
  'Безлимит персонажей и хронологии',
  'Автокопии за 30 дней и именованные версии',
  'Приоритетная поддержка и закрытый чат',
];

interface Props {
  onClose: () => void;
  skipPro?: boolean;
}

/** Выбранный период переживает закрытие окна: живёт, пока открыта вкладка. */
let lastInterval: BillingInterval = 'monthly';

// По Москве, как решает день списания get_billing_due.
function formatDay(date: Date): string {
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' });
}

const TERMS_STYLE = {
  font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)',
  display: 'flex', flexDirection: 'column', gap: 3,
} as const;

export function UpgradeModal({ onClose, skipPro = false }: Props) {
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);
  const [lifetimeSlots, setLifetimeSlots] = useState<number | null>(null);
  const [slotsError, setSlotsError] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [failedPlan, setFailedPlan] = useState<'pro' | 'lifetime' | null>(null);
  const [recurringConsent, setRecurringConsent] = useState(false);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>(lastInterval);
  const { enabled: paymentsEnabled } = useFeatureFlag('payments_enabled');
  const isAnnual = billingInterval === 'annual';
  const terms = proPurchaseTerms(profile, billingInterval);
  // Цена и пометка берутся из профиля так же, как их считает сервер, а не от того, откуда открыли окно.
  const grandfathered = terms.amount === proPrice(billingInterval, true);
  const today = formatDay(new Date());
  const paidPro = profile?.plan === 'pro' && hasPaidSubscription(profile) ? profile : null;

  function chooseInterval(interval: BillingInterval) {
    if (interval === billingInterval) return;
    lastInterval = interval;
    setBillingInterval(interval);
    // Согласие давали на прежний текст («ежемесячные» / «ежегодные»).
    setRecurringConsent(false);
  }

  async function handlePurchase(plan: 'pro' | 'pro_annual' | 'lifetime') {
    setIsLoading(true);
    setPurchaseError(null);
    setFailedPlan(null);
    try {
      // Согласие на рекуррент записывает сервер (create-payment-url): IP, UA, версия текста.
      window.location.href = await startCheckout(plan, plan !== 'lifetime' && recurringConsent);
    } catch (e) {
      setPurchaseError(toUserMessage(e, 'Не удалось перейти к оплате. Попробуйте ещё раз.'));
      setFailedPlan(plan === 'lifetime' ? 'lifetime' : 'pro');
      setIsLoading(false);
    }
  }

  useEffect(() => {
    let mounted = true;
    getLifetimeSlotsRemaining()
      .then((slots) => {
        if (!mounted) return;
        if (slots !== null && !Number.isNaN(slots) && slots >= 0) {
          setLifetimeSlots(slots);
        } else {
          setSlotsError(true);
        }
      })
      .catch(() => {
        if (mounted) {
          setSlotsError(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const slotsLeft = lifetimeSlotsLeft(lifetimeSlots);
  const showLifetime = !slotsError && lifetimeSlots !== null && lifetimeSlots > 0;

  return (
    <Dialog
      open
      onClose={onClose}
      layer="top"
      label={skipPro ? 'Перейти на Lifetime' : 'Перейти на Pro'}
      width={360}
      flush
    >
      <div style={{
        display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
        padding: '20px 24px 16px', flexShrink: 0,
      }}>
        <div>
          <div style={{ font: '600 var(--fs-lg) var(--font-ui)', color: 'var(--ink)', letterSpacing: '-0.01em', marginBottom: 3 }}>
            {skipPro ? 'Перейти на Lifetime' : 'Перейти на Pro'}
          </div>
          <div style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)' }}>
            {skipPro ? 'Один раз — навсегда, без ежемесячной оплаты' : 'Полный доступ ко всем функциям редактора'}
          </div>
        </div>
        <button
          type="button"
          className="tb-btn"
          onClick={onClose}
          aria-label="Закрыть"
          title="Закрыть"
          style={{ fontSize: 'var(--fs-xl)', lineHeight: 1, padding: '0 6px', color: 'var(--ink-4)', flexShrink: 0 }}
        >
          ×
        </button>
      </div>

      <div className="dialog__body" style={{
        padding: '0 24px 20px',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--border) transparent',
      }}>

        {!skipPro && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
              {PRO_FEATURES.map(f => (
                <div key={f} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ color: 'var(--ok)', fontSize: 'var(--fs-ui)', flexShrink: 0, lineHeight: 1 }}>✓</span>
                  <span style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-2)' }}>{f}</span>
                </div>
              ))}
            </div>

            <div style={{ marginBottom: 12 }}>
              <BillingIntervalToggle value={billingInterval} onChange={chooseInterval} grandfathered={grandfathered} />
            </div>

            <div style={{
              background: 'var(--bg)', borderRadius: 'var(--r-10)',
              padding: '12px 14px', marginBottom: 16,
              display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap',
            }}>
              <span style={{ font: '700 var(--fs-display-sm) var(--font-ui)', color: 'var(--ink)', letterSpacing: '-0.03em' }}>
                {formatRub(terms.amount)}
              </span>
              <span style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-4)' }}>{isAnnual ? '/ год' : '/ месяц'}</span>
              {isAnnual && (
                <span style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-4)' }}>
                  · {formatRub(Math.round(terms.amount / 12))}/мес
                </span>
              )}
              {grandfathered && (
                <span style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ok)', marginLeft: 2 }}>· ранняя цена навсегда</span>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <RecurringConsent interval={billingInterval} checked={recurringConsent} onChange={setRecurringConsent} />
              {!paymentsEnabled && (
                <p style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)', margin: '0 0 4px', textAlign: 'center' }}>
                  Оплата временно недоступна. Попробуйте позже.
                </p>
              )}
              <button
                type="button"
                className="btn btn--primary"
                style={{ justifyContent: 'center', fontSize: 'var(--fs-ui)', height: 38 }}
                onClick={() => handlePurchase(planKeyFor(billingInterval))}
                disabled={isLoading || !recurringConsent || !paymentsEnabled}
              >
                {isLoading ? 'Переход к оплате…' : 'Оформить подписку'}
              </button>
              <div style={{ ...TERMS_STYLE, margin: '0 0 4px' }}>
                <span>Спишем сегодня, {today}: {formatRub(terms.amount)}</span>
                <span>Доступ к Pro до {formatDay(terms.until)}</span>
                <span>Следующее списание {formatDay(terms.until)}: {formatRub(terms.nextAmount)}</span>
                <span>Дальше раз в {isAnnual ? 'год' : 'месяц'}. Отменить продление можно в «Настройки» → «Подписка».</span>
                {isTrialActive(profile) && (
                  <span>Пробные дни не добавляются: оплаченный срок начинается с оплаты.</span>
                )}
              </div>
              <button type="button" className="btn" onClick={onClose} style={{ justifyContent: 'center', fontSize: 'var(--fs-ui)', height: 38 }}>
                Позже
              </button>
              {purchaseError && failedPlan === 'pro' && (
                <p role="alert" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--danger)', margin: '4px 0 0', textAlign: 'center' }}>
                  {purchaseError}
                </p>
              )}
            </div>
          </>
        )}

        {skipPro && slotsError && (
          <div style={{
            textAlign: 'center',
            padding: '24px 0 8px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 16,
          }}>
            <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', margin: 0 }}>
              Не удалось загрузить данные о тарифе. Попробуйте позже
            </p>
            <button
              type="button"
              className="btn"
              onClick={onClose}
              style={{ justifyContent: 'center', fontSize: 'var(--fs-ui)', height: 36, width: '100%' }}
            >
              Закрыть
            </button>
          </div>
        )}

        {lifetimeSlots === null && !slotsError && (
          <div style={{
            borderTop: skipPro ? 'none' : '1px solid var(--border-soft)',
            marginTop: skipPro ? 0 : 16,
            paddingTop: skipPro ? 0 : 16,
          }}>
            <div className="skeleton" style={{ height: 14, width: '60%', marginBottom: 10 }} />
            <div className="skeleton" style={{ height: 22, width: '40%', marginBottom: 10 }} />
            <div className="skeleton" style={{ height: 36, width: '100%', borderRadius: 'var(--r-2)' }} />
          </div>
        )}

        {skipPro && !slotsError && lifetimeSlots === 0 && (
          <div style={{ textAlign: 'center', padding: '16px 0 8px', color: 'var(--ink-3)', font: '400 var(--fs-ui) var(--font-ui)' }}>
            Все места по тарифу Lifetime сейчас заняты.
          </div>
        )}

        {showLifetime && (
          <div style={{
            borderTop: skipPro ? 'none' : '1px solid var(--border-soft)',
            marginTop: skipPro ? 0 : 16,
            paddingTop: skipPro ? 0 : 16,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div>
                <span style={{ font: '600 var(--fs-md) var(--font-ui)', color: 'var(--ink)' }}>Lifetime</span>
                <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)', marginLeft: 8 }}>один раз · навсегда</span>
              </div>
              {slotsLeft && <span style={{
                font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.08em',
                color: 'var(--accent)', background: 'var(--accent-soft)',
                border: '1px solid color-mix(in oklch, var(--accent) 30%, transparent)',
                borderRadius: 5, padding: '2px 7px',
              }}>
                {slotsLeft}
              </span>}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 10 }}>
              <span style={{ font: '700 var(--fs-headline) var(--font-ui)', color: 'var(--ink)', letterSpacing: '-0.03em' }}>{formatRub(LIFETIME_PRICE)}</span>
              <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)' }}>разовый платёж</span>
            </div>
            {paidPro && (
              <p style={{ ...TERMS_STYLE, margin: '0 0 10px', display: 'block' }}>
                Остаток оплаченного Pro{paidPro.plan_expires_at ? ` (до ${formatDay(new Date(paidPro.plan_expires_at))})` : ''} не
                засчитывается автоматически в стоимость Lifetime. По вопросу возврата обратитесь в поддержку согласно оферте.
                {paidPro.recurring_inv_id && !paidPro.cancel_at_period_end ? ' Автопродление Pro прекратится.' : ''}
              </p>
            )}
            <button
              type="button"
              className="btn"
              style={{ justifyContent: 'center', fontSize: 'var(--fs-ui)', height: 36, width: '100%' }}
              onClick={() => handlePurchase('lifetime')}
              disabled={isLoading || !paymentsEnabled}
            >
              {isLoading ? 'Переход к оплате…' : 'Купить Lifetime'}
            </button>
            {purchaseError && failedPlan === 'lifetime' && (
              <p role="alert" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--danger)', margin: '8px 0 0', textAlign: 'center' }}>
                {purchaseError}
              </p>
            )}
            <div style={{ ...TERMS_STYLE, marginTop: 8 }}>
              <span>Спишем сегодня, {today}: {formatRub(LIFETIME_PRICE)}, один раз</span>
              <span>Доступ без срока, продлений нет</span>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

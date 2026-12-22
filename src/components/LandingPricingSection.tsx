import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { revealVariants } from '../lib/motion';
import { AnimatedPricingCard } from './AnimatedPricingCard';
import { getLifetimeSlotsRemaining, getProfile } from '../lib/profiles';
import { SectionLabel } from './LandingSectionLabel';
import { BillingIntervalToggle } from './BillingIntervalToggle';
import { RecurringConsent } from './RecurringConsent';
import { useAuth } from '../lib/auth';
import { trackGoal } from '../lib/analytics';
import { checkCheckoutPlan, PENDING_CONSENT_KEY, isRecurringPlan, startCheckout } from '../lib/checkout';
import { plural } from '../lib/i18n';
import type { BillingInterval } from '../lib/pricing';
import {
  LIFETIME_PRICE, PRO_PRICES, formatRub,
  isGrandfatheringActive, planKeyFor, proPrice,
} from '../lib/pricing';

type PlanKey = 'pro' | 'pro_annual' | 'lifetime' | null;

export function LandingPricing() {
  const [lifetimeSlots, setLifetimeSlots] = useState<number | null>(null);
  const [slotsLoaded, setSlotsLoaded] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState<'pro' | 'pro_annual' | 'lifetime' | null>(null);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('monthly');
  const [proConsent, setProConsent] = useState(false);
  // Кнопка Pro не блокируется молча: по нажатию без согласия подсвечиваем чекбокс и говорим, чего не хватает.
  const [consentMissing, setConsentMissing] = useState(false);
  const consentRef = useRef<HTMLDivElement>(null);
  const [checkoutError, setCheckoutError] = useState<{ plan: PlanKey; message: string } | null>(null);
  const { session } = useAuth();
  const navigate = useNavigate();

  const early = isGrandfatheringActive();

  const chooseInterval = (interval: BillingInterval) => {
    if (interval === billingInterval) return;
    setBillingInterval(interval);
    // Согласие давали на прежний текст («ежемесячные» / «ежегодные»).
    setProConsent(false);
  };

  useEffect(() => {
    let mounted = true;
    getLifetimeSlotsRemaining()
      .then((slots) => {
        if (!mounted) return;
        if (slots !== null) setLifetimeSlots(slots);
        setSlotsLoaded(true);
      })
      .catch(() => {
        if (mounted) setSlotsLoaded(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleCtaClick = async (planKey: 'pro' | 'pro_annual' | 'lifetime' | null) => {
    if (!planKey) {
      trackGoal('cta_pricing_free');
      navigate('/login?tab=signup');
      return;
    }
    const recurring = isRecurringPlan(planKey);
    if (recurring && !proConsent) {
      trackGoal('pricing_pro_consent_missing');
      setConsentMissing(true);
      consentRef.current?.querySelector('input')?.focus();
      return;
    }
    trackGoal(planKey === 'lifetime' ? 'cta_pricing_lifetime' : 'cta_pricing_pro');
    setCheckoutError(null);
    if (!session) {
      sessionStorage.setItem('pending_plan', planKey);
      // Согласие дано здесь, до регистрации: после входа usePostAuthRedirect не спросит повторно.
      if (recurring) sessionStorage.setItem(PENDING_CONSENT_KEY, planKey);
      navigate(`/login?tab=signup&plan=${planKey}`);
      return;
    }
    setLoadingPlan(planKey);
    try {
      const profile = await getProfile(session.user.id);
      checkCheckoutPlan(planKey, profile);
      window.location.href = await startCheckout(planKey, recurring);
    } catch (e) {
      setLoadingPlan(null);
      setCheckoutError({ plan: planKey, message: e instanceof Error ? e.message : 'Не удалось перейти к оплате.' });
    }
  };

  // Пока число не пришло (или запрос не удался), остаток не показываем вовсе: «Осталось …» выглядит сломанным.
  const slotsText = lifetimeSlots !== null
    ? `${lifetimeSlots} ${plural(lifetimeSlots, 'место', 'места', 'мест')}`
    : null;

  const tiers = [
    {
      name: 'Free', price: '0 ₽', sub: 'навсегда',
      summary: 'Одна книга навсегда — без привязки банковской карты и ограничений по времени; учебная книга в этот лимит не входит.',
      features: [
        ['Одна книга · редактор · 4 режима', true],
        ['До 3 персонажей (со связями)', true],
        ['Хронология · до 10 событий', true],
        ['Карта мира · заметки', true],
        ['Сводка · карта активности · серия дней', true],
        ['Экспорт: TXT, HTML и Markdown', true],
        ['Экспорт EPUB, FB2 (для читалок), DOCX и PDF', false],
        ['Безлимит персонажей и хронологии', false],
      ] as [string, boolean][],
      cta: 'Начать писать бесплатно', accent: false, tag: null, planKey: null as PlanKey,
    },
    {
      name: 'Pro',
      price: formatRub(proPrice(billingInterval, early)),
      priceOld: early ? formatRub(PRO_PRICES.base[billingInterval]) : undefined,
      sub: billingInterval === 'annual'
        ? `в год · ${formatRub(Math.round(proPrice('annual', early) / 12))}/мес`
        : 'в месяц',
      promoBadge: early ? '⏰ Ранняя цена · до 1 сентября' : undefined,
      summary: 'Для тех, кто работает всерьёз — безлимит персонажей, хронологии и полный экспорт. 7 дней Pro без карты можно включить один раз, когда не хватит персонажей, событий, второй книги или нужного формата экспорта.',
      features: [
        ['Безлимит книг и персонажей', true],
        ['Безлимит хронологии', true],
        ['Экспорт EPUB, FB2 (для читалок), DOCX и PDF', true],
        ['Автокопии за 30 дней и именованные версии', true],
        ['Приоритетная поддержка', true],
        ['Доступ к закрытому чату автора', true],
      ] as [string, boolean][],
      // Не «Чаще выбирают»: оплат ещё нет, такая статистика была бы выдумкой. Ярлык называет причину платить.
      cta: 'Перейти на Pro', accent: true, tag: 'Для большой книги', planKey: planKeyFor(billingInterval) as PlanKey,
    },
    {
      name: 'Lifetime', price: formatRub(LIFETIME_PRICE), sub: 'один раз · навсегда',
      summary: `Разовая оплата. Все обновления Pro — на всю жизнь.${slotsText ? ` Осталось ${slotsText}.` : ''}`,
      features: [
        ['Всё из тарифа Pro', true],
        ['Все будущие обновления', true],
        ['Никаких подписок', true],
        ['Приоритетная поддержка', true],
        ['Имя в титрах первых авторов', true],
        ['Закрытое сообщество авторов', true],
        [`Только первые 50 покупателей`, true],
      ] as [string, boolean][],
      cta: 'Купить Lifetime', accent: false, tag: slotsText ? `Осталось ${slotsText}` : null, planKey: 'lifetime' as PlanKey,
    },
  ];

  // null = загружается; 0 = слоты кончились → скрываем Lifetime
  const visibleTiers = lifetimeSlots === 0 ? tiers.filter(t => t.name !== 'Lifetime') : tiers;

  return (
    <section id="pricing" style={{ padding: 'clamp(80px,10vw,120px) clamp(20px,4vw,56px)', background: 'var(--bg-deep)', borderTop: '1px solid var(--border-soft)' }}>
      <div className="lnd-max">
        <SectionLabel align="center" kicker="Тарифы" title="Начните бесплатно." subtitle="Бесплатный план — не «пробный период на 14 дней». Одна книга навсегда. Переходите на Pro, когда проект вырастет." />
        <div className="lnd-prices">
          {visibleTiers.map((t) => (
            <motion.div
              key={t.name}
              variants={revealVariants}
              initial="initial"
              whileInView="animate"
              viewport={{ once: true, margin: '-80px' }}
            >
              <AnimatedPricingCard
                className={`lnd-price-card${t.accent ? ' lnd-price-card--accent' : ''}`}
                style={{ position: 'relative', background: t.accent ? 'var(--surface)' : 'var(--bg)', border: t.accent ? '1px solid var(--accent)' : '1px solid var(--border-soft)', borderRadius: 14, padding: '32px 28px 28px', boxShadow: t.accent ? '0 20px 60px oklch(0 0 0 / 0.3),0 0 0 4px var(--accent-soft)' : 'none' }}
              >
              {t.tag && <div style={{ position: 'absolute', top: -12, left: '50%', transform: 'translateX(-50%)', padding: '4px 12px', borderRadius: 'var(--r-full)', background: t.accent ? 'var(--accent-deep)' : 'var(--surface-2)', color: t.accent ? 'var(--on-accent)' : 'var(--ink-2)', font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.12em', textTransform: 'uppercase', border: t.accent ? 'none' : '1px solid var(--border)', whiteSpace: 'nowrap' }}>{t.tag}</div>}
              <div className="lnd-price-head">
                <div style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: t.accent ? 'var(--accent)' : 'var(--ink-3)' }}>{t.name}</div>
                {t.name === 'Pro' && (
                  <BillingIntervalToggle value={billingInterval} onChange={chooseInterval} grandfathered={early} />
                )}
              </div>
              <div>
              <div style={{ marginBottom: 6 }}>
                {'priceOld' in t && t.priceOld && (
                  <span style={{ display: 'block', font: '400 var(--fs-lg) var(--font-serif)', color: 'var(--ink-4)', textDecoration: 'line-through', marginBottom: 2 }}>
                    {t.priceOld}
                  </span>
                )}
                <span style={{ font: '600 48px var(--font-serif)', letterSpacing: '-0.018em', color: 'var(--ink)' }}>{t.price}</span>
              </div>
              <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-3)', marginBottom: 'promoBadge' in t && t.promoBadge ? 8 : 18 }}>
                {t.sub}
              </div>
              {'promoBadge' in t && t.promoBadge && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', background: 'color-mix(in oklch, var(--warn) 10%, transparent)', border: '1px solid color-mix(in oklch, var(--warn) 28%, transparent)', borderRadius: 'var(--r-full)', font: '500 var(--fs-meta) var(--font-mono)', color: 'var(--warn)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 18 }}>
                  {t.promoBadge}
                </div>
              )}
              </div>
              <p style={{ font: '400 var(--fs-md)/1.5 var(--font-serif)', color: 'var(--ink-2)', marginBottom: 24, paddingBottom: 24, borderBottom: '1px solid var(--border-soft)' }}>{t.summary}</p>
              <div className="lnd-price-body">
              <ul style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 28, flex: 1 }}>
                {t.features.map(([l, on], fi) => (
                  <li key={fi} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 'var(--fs-ui)', color: on ? 'var(--ink)' : 'var(--ink-3)' }}>
                    <span style={{ flexShrink: 0, marginTop: 3, color: on ? 'var(--accent-2)' : 'var(--ink-3)' }}>
                      {on
                        ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M5 13l4 4L19 7"/></svg>
                        : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="6" y1="12" x2="18" y2="12"/></svg>
                      }
                    </span>
                    {l}
                  </li>
                ))}
              </ul>
              {t.name === 'Pro' && (
                <div style={{ marginBottom: 12 }}>
                  <div
                    ref={consentRef}
                    style={consentMissing ? { outline: '1px solid var(--danger)', outlineOffset: 6, borderRadius: 6 } : undefined}
                  >
                    <RecurringConsent
                      interval={billingInterval}
                      checked={proConsent}
                      onChange={(value) => { setProConsent(value); if (value) setConsentMissing(false); }}
                    />
                  </div>
                  {consentMissing && (
                    <p role="alert" style={{ margin: '10px 0 0', fontSize: 'var(--fs-sm)', color: 'var(--danger)', lineHeight: 1.5 }}>
                      Отметьте согласие на автоматические списания: без него оплата не начнётся.
                    </p>
                  )}
                </div>
              )}
              <button
                onClick={() => void handleCtaClick(t.planKey)}
                disabled={loadingPlan !== null || (t.planKey === 'lifetime' && !slotsLoaded)}
                className={t.accent ? 'btn btn--primary' : 'btn'}
                style={{ height: 44, fontSize: 'var(--fs-md)', justifyContent: 'center', width: '100%', display: 'flex', alignItems: 'center' }}
              >
                {loadingPlan !== null && loadingPlan === t.planKey ? 'Подождите…' : t.cta}
              </button>
              {checkoutError && checkoutError.plan === t.planKey && (
                <p role="alert" style={{ margin: '10px 0 0', fontSize: 'var(--fs-sm)', color: 'var(--danger)', textAlign: 'center', lineHeight: 1.5 }}>
                  {checkoutError.message}
                </p>
              )}
              {/* У Free подписи нет, но место под неё остаётся: кнопки трёх карточек стоят на одном уровне. */}
              <p className="lnd-price-note">
                {t.name !== 'Free' && (
                  <>
                    Нажимая кнопку, вы соглашаетесь с{' '}
                    <Link to="/offer" style={{ color: 'var(--ink-3)', textDecoration: 'underline' }}>условиями оферты</Link>
                  </>
                )}
              </p>
              </div>
              </AnimatedPricingCard>
            </motion.div>
          ))}
        </div>
        <p style={{ textAlign: 'center', marginTop: 32, fontSize: 'var(--fs-ui)', color: 'var(--ink-3)' }}>
          <span style={{ color: 'var(--ink-2)' }}>Возврат за Pro — в течение 14 дней по условиям оферты.</span>
        </p>
      </div>
    </section>
  );
}

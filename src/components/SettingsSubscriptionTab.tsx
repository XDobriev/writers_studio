import { useRef, useState } from 'react';
import { useSubscription, type AnnualRenewalTerms, type Plan } from '../lib/useSubscription';
import { UpgradeModal } from './UpgradeModal';
import { ConfirmDialog } from './ConfirmDialog';
import { CancelSubscriptionDialog } from './CancelSubscriptionDialog';
import { plural } from '../lib/i18n';
import { formatRub, proPrice } from '../lib/pricing';
import { RecurringConsent } from './RecurringConsent';
import { planLimits } from '../lib/profiles';
import { useFocusIfLost } from '../lib/useModalFocus';

const PLAN_META: Record<Plan, { name: string; desc: string }> = {
  free:     { name: 'Бесплатный план', desc: '1 книга · базовый редактор · экспорт в TXT, HTML и Markdown' },
  pro:      { name: 'Pro',             desc: 'Безлимит книг · все функции · экспорт' },
  lifetime: { name: 'Lifetime',        desc: 'Безлимит книг · все функции · навсегда' },
};

interface Props {
  userId: string | undefined;
  isActive: boolean;
}

const REFUND_STATUS_STYLE = {
  borderTop: '1px solid var(--border-soft)', paddingTop: 8, margin: '2px 0 0',
  fontSize: 'var(--fs-sm)', color: 'var(--ink-3)', textAlign: 'center',
} as const;

export function SettingsSubscriptionTab({ userId, isActive }: Props) {
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [annualConfirmOpen, setAnnualConfirmOpen] = useState(false);
  const [annualConsent, setAnnualConsent] = useState<(AnnualRenewalTerms & { userId: string | undefined }) | null>(null);
  const {
    plan, planExpiresAt, planInterval, annualRenewalAt, annualRenewalAmount,
    annualRenewalLoading, annualRenewalError, handleAnnualRenewal, isTrial, trialEndsAt, grandfathered, hasRecurring, cancelAtPeriodEnd, renewalFailed, renewalPending, planLoaded,
    lastProPayment, refundInProgress, refundLoading, refundError, refundNotice, refundDone,
    refundPayment, openRefundConfirm, closeRefundConfirm, handleRefund,
    cancelLoading, cancelError, cancelConfirmOpen, setCancelConfirmOpen,
    handleCancel, handleResume,
    pause, cancelNotice, handlePause, handlePauseEnd,
  } = useSubscription(userId, isActive);
  const [returnConfirmOpen, setReturnConfirmOpen] = useState(false);

  const expiresFormatted = planExpiresAt
    ? new Date(planExpiresAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;
  const periodEnded = !!planExpiresAt && Date.parse(planExpiresAt) <= Date.now();
  // Дата паузы — по Москве: в этот день планировщик спишет карту.
  const pauseDate = pause ? new Date(pause.until).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow',
  }) : null;
  const monthlySum = formatRub(proPrice('monthly', grandfathered));
  const nextSum = formatRub(annualRenewalAmount ?? proPrice(planInterval, grandfathered));
  const trialExpiresFormatted = trialEndsAt
    ? new Date(trialEndsAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;

  const free = planLimits(false);
  const annualPrice = proPrice('annual', grandfathered);
  const annualDate = annualRenewalAt ?? planExpiresAt;
  const annualDateLabel = annualDate ? new Date(annualDate).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow',
  }) : null;
  const canScheduleAnnual = !refundInProgress && !pause && plan === 'pro' && !isTrial && planInterval === 'monthly' && hasRecurring
    && !cancelAtPeriodEnd && !renewalPending && annualDateLabel !== null;
  const pauseOffer = plan === 'pro' && !isTrial && planInterval === 'monthly' && hasRecurring && !pause
    && !cancelAtPeriodEnd && !renewalPending && planExpiresAt && !periodEnded
    ? { expiresAt: planExpiresAt, amount: proPrice('monthly', grandfathered), annualScheduled: annualRenewalAmount !== null, onPause: handlePause }
    : null;
  const cancelErrorLine = cancelError && (
    <p role="alert" style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--danger)', margin: '2px 0 0', textAlign: 'center' }}>
      {cancelError}
    </p>
  );
  const canUndoAnnual = !refundInProgress && annualRenewalAmount !== null && !cancelAtPeriodEnd && !renewalPending && !renewalFailed;
  const confirmedAnnualTerms = annualConsent && canScheduleAnnual && annualRenewalAmount === null
    && annualConsent.date === annualDate && annualConsent.amount === annualPrice && annualConsent.userId === userId
    ? annualConsent
    : null;
  if (annualConsent && !confirmedAnnualTerms) setAnnualConsent(null);

  // Кнопки годового Pro сменяют друг друга: фокус переходит на первую из появившихся.
  const annualRef = useRef<HTMLDivElement>(null);
  useFocusIfLost(`${annualConfirmOpen} ${annualRenewalAmount !== null}`, () => annualRef.current?.querySelector<HTMLElement>('input, button'));

  const closeAnnualForm = () => {
    setAnnualConfirmOpen(false);
    setAnnualConsent(null);
  };
  const confirmAnnualRenewal = async () => {
    if (!confirmedAnnualTerms) return;
    setAnnualConsent(null);
    if (await handleAnnualRenewal(confirmedAnnualTerms)) closeAnnualForm();
  };

  // Пока возврат не завершён, сервер не списывает автопродление, а после завершения закрывает мандат:
  // действия с продлением (отмена, годовой, Lifetime) и дата следующего списания вводили бы в заблуждение.
  const refundPending = refundInProgress && !refundNotice;
  const refundableDays = lastProPayment?.confirmed_at
    ? Math.ceil((new Date(lastProPayment.confirmed_at).getTime() + 14 * 86400_000 - Date.now()) / 86400_000)
    : 0;
  const refundDate = refundPayment?.confirmed_at
    ? new Date(refundPayment.confirmed_at).toLocaleDateString('ru-RU')
    : '';

  return (
    <>
      <div id="sm-panel-subscription" role="tabpanel" aria-labelledby="sm-tab-subscription" tabIndex={0} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {planLoaded && renewalFailed && (
          <div className="sub-alert" role="alert">
            <p className="sub-alert__text">
              {pause
                ? 'Не удалось вернуть Pro после паузы: автосписание не прошло.'
                : `Не удалось продлить подписку: автосписание не прошло${expiresFormatted ? ` (срок истёк ${expiresFormatted})` : ''}.`}
              {' '}Оплатите Pro новой картой — доступ вернётся сразу.
            </p>
            <button className="btn btn--primary" style={{ fontSize: 'var(--fs-ui)', height: 38 }} onClick={() => setUpgradeOpen(true)}>
              Оплатить Pro
            </button>
          </div>
        )}
        <div style={{ background: 'var(--bg)', borderRadius: 'var(--r-10)', padding: '14px 16px' }}>
          {!planLoaded
            ? <div style={{ height: 52, borderRadius: 'var(--r-6)', background: 'var(--surface-2)' }} />
            : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <div style={{ font: '600 var(--fs-md) var(--font-ui)', color: 'var(--ink)', marginBottom: 3 }}>
                      {isTrial ? 'Пробный период Pro' : PLAN_META[plan].name}
                    </div>
                    <div style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)' }}>{PLAN_META[plan].desc}</div>
                    {isTrial && trialExpiresFormatted && (
                      <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-4)', marginTop: 5 }}>
                        Бесплатный доступ до {trialExpiresFormatted}
                      </div>
                    )}
                    {plan === 'pro' && !isTrial && expiresFormatted && (
                      <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: cancelAtPeriodEnd ? 'var(--danger)' : 'var(--ink-4)', marginTop: 5 }}>
                        {refundInProgress && !cancelAtPeriodEnd
                          ? 'Идёт возврат · автосписаний не будет'
                          : cancelAtPeriodEnd
                          ? `Отменена · доступ до ${expiresFormatted}`
                          : renewalPending ? 'Проверяем автосписание · доступ к Pro сохраняется'
                          : pause ? `Pro действует до ${expiresFormatted}, потом пауза`
                          : hasRecurring ? `Следующее списание ${annualRenewalAt ? annualDateLabel : expiresFormatted} · ${nextSum}`
                          : `Активна до ${expiresFormatted}`
                        }
                      </div>
                    )}
                    {plan === 'pro' && !isTrial && grandfathered && !cancelAtPeriodEnd && !refundInProgress && (
                      <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ok)', marginTop: 5, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span>✦</span>
                        <span>Ранняя цена · {formatRub(proPrice(planInterval, true))}/{planInterval === 'annual' ? 'год' : 'мес'} навсегда</span>
                      </div>
                    )}
                  </div>
                  {plan !== 'free' && (
                    <span style={{
                      font: '500 var(--fs-label) var(--font-mono)', color: 'var(--accent)',
                      background: 'var(--accent-soft)',
                      border: '1px solid color-mix(in oklch, var(--accent) 30%, transparent)',
                      borderRadius: 'var(--r-6)', padding: '3px 8px', letterSpacing: '0.06em', textTransform: 'uppercase',
                      whiteSpace: 'nowrap', flexShrink: 0,
                    }}>
                      {plan === 'lifetime' ? 'Lifetime' : isTrial ? 'Pro · триал' : planInterval === 'annual' ? 'Pro · годовой' : 'Pro'}
                    </span>
                  )}
                </div>

                {isTrial && trialExpiresFormatted && (
                  <div style={{ font: '400 var(--fs-sm)/1.55 var(--font-ui)', color: 'var(--ink-3)' }}>
                    <div style={{ font: '600 var(--fs-sm) var(--font-ui)', color: 'var(--ink)', marginBottom: 4 }}>
                      Что будет после пробной недели
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 18, listStyle: 'disc', display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <li>Всё написанное останется: книги можно читать, править и скачивать в TXT, HTML и Markdown.</li>
                      <li>
                        Сверх бесплатного лимита ({free.maxBooks} {plural(free.maxBooks, 'книга', 'книги', 'книг')},{' '}
                        {free.maxCharacters} {plural(free.maxCharacters, 'герой', 'героя', 'героев')},{' '}
                        {free.maxTimelineEvents} {plural(free.maxTimelineEvents, 'событие', 'события', 'событий')} и{' '}
                        {free.maxArticles} {plural(free.maxArticles, 'статья', 'статьи', 'статей')} энциклопедии) новое не создаётся.
                      </li>
                      <li>У главы хранятся 10 последних автокопий, более старые удаляются. Версии с вашими названиями сохранятся и снова откроются на Pro. DOCX, EPUB, FB2 и PDF — только на Pro.</li>
                    </ul>
                  </div>
                )}

                {pause && !refundInProgress && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {pause.state !== 'failed' && (
                      <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>
                        {pause.state === 'paused'
                          ? `Пауза до ${pauseDate} — в этот день спишем ${monthlySum} с той же карты, и Pro вернётся.`
                          : `Пауза закончилась: спишем ${monthlySum} с той же карты в течение суток, после оплаты вернётся Pro.`}
                      </p>
                    )}
                    {pause.state === 'paused' && (
                      <button
                        className="btn btn--ghost"
                        style={{ fontSize: 'var(--fs-ui)', height: 38 }}
                        onClick={() => { if (periodEnded) setReturnConfirmOpen(true); else void handlePauseEnd(); }}
                        disabled={cancelLoading}
                      >
                        {periodEnded ? 'Вернуться сейчас' : 'Убрать паузу'}
                      </button>
                    )}
                    <button
                      className="btn btn--ghost"
                      style={{ fontSize: 'var(--fs-ui)', height: 38, color: 'var(--ink-3)' }}
                      onClick={() => setCancelConfirmOpen(true)}
                      disabled={cancelLoading}
                    >
                      Отменить подписку
                    </button>
                    {cancelErrorLine}
                  </div>
                )}
                {cancelNotice && <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>{cancelNotice}</p>}

                {plan === 'free' && !canUndoAnnual && (!pause || pause.state === 'failed') && (
                  <button
                    className="btn btn--primary"
                    onClick={() => setUpgradeOpen(true)}
                    style={{ fontSize: 'var(--fs-ui)', height: 38 }}
                  >
                    Перейти на Pro
                  </button>
                )}

                {(canScheduleAnnual || canUndoAnnual) && (
                  <div ref={annualRef} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {annualRenewalAmount !== null ? (
                      <>
                        <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>
                          Годовой Pro с {annualDateLabel} · {formatRub(annualRenewalAmount)} в год
                        </p>
                        <button className="btn btn--ghost" disabled={annualRenewalLoading}
                          onClick={() => { void handleAnnualRenewal(null); }}>
                          Отменить переход
                        </button>
                      </>
                    ) : annualConfirmOpen ? (
                      <>
                        <p style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>
                          {annualDateLabel} спишем {formatRub(annualPrice)} за годовой Pro. Оплаченный месяц сохраняется.
                        </p>
                        <RecurringConsent
                          interval="annual"
                          checked={confirmedAnnualTerms !== null}
                          onChange={checked => setAnnualConsent(checked && annualDate ? { date: annualDate, amount: annualPrice, userId } : null)}
                        />
                        <button className="btn btn--primary" disabled={!confirmedAnnualTerms || annualRenewalLoading}
                          onClick={() => { void confirmAnnualRenewal(); }}>
                          Подтвердить переход
                        </button>
                        <button className="btn btn--ghost" disabled={annualRenewalLoading} onClick={closeAnnualForm}>
                          Закрыть
                        </button>
                      </>
                    ) : (
                      <button className="btn btn--ghost" onClick={() => setAnnualConfirmOpen(true)}>
                        Перейти на годовой Pro
                      </button>
                    )}
                    {annualRenewalError && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--danger)' }}>{annualRenewalError}</p>}
                  </div>
                )}

                {plan === 'pro' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {isTrial ? (
                      <button
                        className="btn btn--primary"
                        onClick={() => setUpgradeOpen(true)}
                        style={{ fontSize: 'var(--fs-ui)', height: 38 }}
                      >
                        Перейти на Pro
                      </button>
                    ) : (
                      !cancelAtPeriodEnd && !refundInProgress && (
                        <button
                          className="btn btn--upsell"
                          onClick={() => setUpgradeOpen(true)}
                          style={{ fontSize: 'var(--fs-ui)', height: 38 }}
                        >
                          Перейти на Lifetime
                        </button>
                      )
                    )}

                    {/* Отмена / Возобновление — только для рекуррентных подписчиков */}
                    {hasRecurring && !refundInProgress && !pause && (
                      cancelAtPeriodEnd ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <button
                            className="btn btn--ghost"
                            style={{ fontSize: 'var(--fs-ui)', height: 38 }}
                            onClick={handleResume}
                            disabled={cancelLoading}
                          >
                            {cancelLoading ? 'Возобновляем…' : 'Возобновить подписку'}
                          </button>
                          {cancelErrorLine}
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <button
                            className="btn btn--ghost"
                            style={{ fontSize: 'var(--fs-ui)', height: 38, color: 'var(--ink-3)' }}
                            onClick={() => setCancelConfirmOpen(true)}
                            disabled={cancelLoading}
                          >
                            Отменить подписку
                          </button>
                          {cancelErrorLine}
                        </div>
                      )
                    )}

                    {/* Автоматический возврат Pro — в течение 14 дней; другие заявления принимает поддержка. */}
                    {!refundDone && lastProPayment && refundableDays > 0 && (
                      <div style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 8, marginTop: 2 }}>
                        <button
                          className="btn btn--ghost"
                          style={{ fontSize: 'var(--fs-sm)', color: 'var(--danger)', width: '100%', justifyContent: 'center' }}
                          onClick={() => openRefundConfirm(lastProPayment)}
                          disabled={refundLoading}
                        >
                          Запросить возврат · ещё {refundableDays} {plural(refundableDays, 'день', 'дня', 'дней')}
                        </button>
                      </div>
                    )}
                    {(refundPending || refundNotice) && (
                      <p role="status" style={REFUND_STATUS_STYLE}>
                        {refundNotice ?? 'Возврат обрабатывается. Деньги вернутся тем же способом, которым вы платили.'}
                      </p>
                    )}
                    {refundError && (
                      <p role="alert" style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--danger)', margin: '6px 0 0', textAlign: 'center' }}>
                        {refundError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          }
        </div>
        {planLoaded && (
          <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-3)', margin: 0 }}>
            Вопросы об оплате и возврате: <a href="mailto:support@avtorstudio.com?subject=Возврат%20средств" style={{ color: 'var(--accent)' }}>написать в поддержку</a>.{' '}
            <a href="/offer" target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>Условия оферты</a>.
          </p>
        )}
      </div>

      {upgradeOpen && (
        <UpgradeModal
          onClose={() => setUpgradeOpen(false)}
          skipPro={plan === 'pro' && !isTrial}
        />
      )}

      <CancelSubscriptionDialog
        open={cancelConfirmOpen}
        expiresFormatted={periodEnded ? null : expiresFormatted}
        loading={cancelLoading}
        pauseOffer={pauseOffer}
        onConfirm={handleCancel}
        onClose={() => setCancelConfirmOpen(false)}
      />

      <ConfirmDialog
        open={returnConfirmOpen}
        tone="primary"
        message={`Вернуться из паузы сейчас?\nСпишем ${monthlySum} с той же карты в течение суток, Pro вернётся после оплаты.`}
        confirmLabel="Вернуться"
        onConfirm={async () => {
          const failure = await handlePauseEnd();
          if (failure) throw new Error(failure);
          setReturnConfirmOpen(false);
        }}
        onCancel={() => setReturnConfirmOpen(false)}
      />

      <ConfirmDialog
        open={refundPayment !== null}
        message={`Возврат оплаты от ${refundDate}.\nЕсли у вас останется оплаченный период Pro, доступ сохранится до его конца.`}
        confirmLabel="Подтвердить возврат"
        onConfirm={handleRefund}
        onCancel={closeRefundConfirm}
      />
    </>
  );
}

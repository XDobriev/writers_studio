import { useEffect, useRef, useState } from 'react';
import { CANCEL_REASONS, PAUSE_MONTHS, PAUSE_REASONS, type CancelReason, type PauseMonths } from '../lib/cancellations';
import { addMonths } from '../lib/checkout';
import { plural } from '../lib/i18n';
import { formatRub } from '../lib/pricing';
import { Dialog } from './Dialog';

/** Паузу предлагаем, только когда сервер её примет: месячный Pro с картой в оплаченном периоде. */
interface PauseOffer {
  expiresAt: string;
  amount: number;
  /** Назначен переход на годовой Pro: пауза его отменит. */
  annualScheduled: boolean;
  onPause: (months: PauseMonths, reason: CancelReason, comment: string) => void | Promise<void>;
}

interface Props {
  open: boolean;
  expiresFormatted: string | null;
  loading: boolean;
  pauseOffer?: PauseOffer | null;
  onConfirm: (reason: CancelReason | null, comment: string) => void | Promise<void>;
  onClose: () => void;
}

const months = (count: number) => `${count} ${plural(count, 'месяц', 'месяца', 'месяцев')}`;

export function CancelSubscriptionDialog({ open, expiresFormatted, loading, pauseOffer, onConfirm, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState<CancelReason | null>(null);
  const [comment, setComment] = useState('');
  const [pauseMonths, setPauseMonths] = useState<PauseMonths>(1);

  useEffect(() => {
    if (!open) { setReason(null); setComment(''); setPauseMonths(1); }
  }, [open]);

  const offer = reason && PAUSE_REASONS.has(reason) ? pauseOffer : null;
  const resumeDate = offer && addMonths(new Date(offer.expiresAt), pauseMonths)
    .toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      layer="top"
      labelledBy="cancel-sub-title"
      width={400}
      initialFocusRef={closeRef}
    >
      <div>
        <h2 id="cancel-sub-title" className="dialog__title">Жаль, что вы уходите</h2>
        <p className="dialog__desc">
          {expiresFormatted
            ? `Доступ к Pro сохранится до ${expiresFormatted} — рукописи никуда не денутся.`
            : 'Рукописи останутся с вами и на бесплатном плане.'}
        </p>
      </div>

      <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <legend className="label" style={{ marginBottom: 6 }}>Что не сложилось? <span style={{ color: 'var(--ink-4)', textTransform: 'none', letterSpacing: 0 }}>— по желанию</span></legend>
        {CANCEL_REASONS.map(({ key, label }) => (
          <label key={key} className="cancel-reason">
            <input
              type="radio"
              name="cancel-reason"
              className="as-radio"
              checked={reason === key}
              onChange={() => setReason(key)}
            />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>

      {offer && (
        <fieldset style={{ border: '1px solid var(--border-soft)', borderRadius: 'var(--r-3)', padding: '4px 14px 14px', margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <legend className="label" style={{ padding: '0 6px' }}>Или взять паузу</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 16 }}>
            {PAUSE_MONTHS.map(count => (
              <label key={count} className="cancel-reason">
                <input
                  type="radio"
                  name="pause-months"
                  className="as-radio"
                  checked={pauseMonths === count}
                  onChange={() => setPauseMonths(count)}
                />
                <span>{months(count)}</span>
              </label>
            ))}
          </div>
          <p className="dialog__desc" style={{ margin: 0 }}>
            До {expiresFormatted} действует Pro, потом будет бесплатный план: всё написанное останется, списаний нет.
            {' '}{resumeDate} спишем {formatRub(offer.amount)} с той же карты, и Pro вернётся.
            Вернуться раньше или отменить подписку можно в любой момент в настройках.
            {offer.annualScheduled && ' Назначенный переход на годовой Pro отменится.'}
          </p>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={loading}
            onClick={() => { if (reason) void offer.onPause(pauseMonths, reason, comment); }}
          >
            Поставить на паузу
          </button>
        </fieldset>
      )}

      <div>
        <label className="label" htmlFor="cancel-comment" style={{ display: 'block', marginBottom: 6 }}>
          Что стоило бы поправить? <span style={{ color: 'var(--ink-4)', textTransform: 'none', letterSpacing: 0 }}>— по желанию</span>
        </label>
        <textarea
          id="cancel-comment"
          className="input"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={2}
          style={{ width: '100%', resize: 'vertical', minHeight: 52, padding: '8px 10px', fontFamily: 'var(--font-ui)' }}
        />
      </div>

      <div className="dialog__actions">
        <button ref={closeRef} onClick={onClose} disabled={loading} className="btn btn--ghost">
          Остаться
        </button>
        <button
          onClick={() => { void onConfirm(reason, comment); }}
          disabled={loading}
          className="btn btn--danger-ghost"
        >
          {loading && <span className="btn-spinner btn-spinner--danger" />}
          {loading ? 'Подождите…' : offer ? 'Отменить совсем' : 'Отменить подписку'}
        </button>
      </div>
    </Dialog>
  );
}

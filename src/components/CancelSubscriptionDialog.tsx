import { useEffect, useRef, useState } from 'react';
import { CANCEL_REASONS, type CancelReason } from '../lib/cancellations';
import { Dialog } from './Dialog';

interface Props {
  open: boolean;
  expiresFormatted: string | null;
  loading: boolean;
  onConfirm: (reason: CancelReason, comment: string) => void | Promise<void>;
  onClose: () => void;
}

export function CancelSubscriptionDialog({ open, expiresFormatted, loading, onConfirm, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState<CancelReason | null>(null);
  const [comment, setComment] = useState('');

  useEffect(() => {
    if (!open) { setReason(null); setComment(''); }
  }, [open]);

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
        <legend className="label" style={{ marginBottom: 6 }}>Что не сложилось?</legend>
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
          onClick={() => { if (reason) void onConfirm(reason, comment); }}
          disabled={loading || !reason}
          className="btn btn--danger-ghost"
        >
          {loading && <span className="btn-spinner btn-spinner--danger" />}
          {loading ? 'Отменяем…' : 'Отменить подписку'}
        </button>
      </div>
    </Dialog>
  );
}

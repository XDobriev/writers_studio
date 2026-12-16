import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';

export function ConfirmDialog({ message, onConfirm, onCancel, open, confirmLabel = 'Удалить', tone = 'danger' }: {
  message: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  open: boolean;
  confirmLabel?: string;
  /** primary — действие не разрушает данные (например, создать ссылку). */
  tone?: 'danger' | 'primary';
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [clicked, setClicked] = useState(false);

  const handleConfirm = async () => {
    if (clicked) return;
    setClicked(true);
    try { await onConfirm(); } catch { setClicked(false); }
  };

  useEffect(() => {
    if (!open) setClicked(false);
  }, [open]);

  // Фокус на «Отмена» при открытии и обратно на вызвавшую кнопку после закрытия.
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      role="alertdialog"
      layer="top"
      label="Подтверждение действия"
      describedBy="confirm-dialog-message"
      width={360}
      initialFocusRef={cancelRef}
      className="confirm-dialog"
    >
      <p id="confirm-dialog-message" className="dialog__message">{message}</p>
      <div className="dialog__actions">
        <button ref={cancelRef} onClick={onCancel} disabled={clicked} className="btn btn--ghost">Отмена</button>
        <button
          onClick={() => { void handleConfirm(); }}
          disabled={clicked}
          className={'btn ' + (tone === 'danger' ? 'btn--danger-ghost' : 'btn--primary')}
        >
          {clicked && <span className={'btn-spinner' + (tone === 'danger' ? ' btn-spinner--danger' : '')} />}
          {clicked ? `${confirmLabel}…` : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}

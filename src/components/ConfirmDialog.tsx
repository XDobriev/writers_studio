import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';

export function ConfirmDialog({ message, onConfirm, onCancel, open, confirmLabel = 'Удалить' }: {
  message: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  open: boolean;
  confirmLabel?: string;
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
          className="btn btn--danger-ghost"
        >
          {clicked && <span className="btn-spinner btn-spinner--danger" />}
          {clicked ? `${confirmLabel}…` : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}

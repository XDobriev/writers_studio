import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import { ErrorBanner } from './ErrorBanner';
import { toUserMessage } from '../lib/errors';

export function ConfirmDialog({ message, onConfirm, onCancel, open, confirmLabel = 'Удалить', tone = 'danger' }: {
  message: string;
  /** Если действие сорвалось — бросить ошибку: окно останется открытым и назовёт причину. */
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  open: boolean;
  confirmLabel?: string;
  /** primary — действие не разрушает данные (например, создать ссылку). */
  tone?: 'danger' | 'primary';
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const [clicked, setClicked] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (clicked) return;
    setClicked(true);
    setFailure(null);
    inFlight.current = true;
    try { await onConfirm(); } catch (e) { setFailure(toUserMessage(e)); setClicked(false); }
    finally { inFlight.current = false; }
  };

  useEffect(() => {
    if (!open) { setClicked(false); setFailure(null); }
  }, [open]);

  // Отключённая кнопка теряет фокус: на время запроса держит его панель, после сбоя — «повторить».
  useEffect(() => {
    if (!open) return; // закрывшееся окно ещё видно в анимации: фокус уже вернулся на вызвавшую кнопку
    if (clicked) panelRef.current?.focus();
    else if (failure) confirmRef.current?.focus();
  }, [open, clicked, failure]);

  // Фокус на «Отмена» при открытии и обратно на вызвавшую кнопку после закрытия.
  return (
    <Dialog
      open={open}
      // Пока запрос идёт, «Отмена» отключена — Esc и подложка тоже: иначе о сбое никто не узнает.
      onClose={() => { if (!inFlight.current) onCancel(); }}
      panelRef={panelRef}
      role="alertdialog"
      layer="top"
      label="Подтверждение действия"
      describedBy="confirm-dialog-message"
      width={360}
      initialFocusRef={cancelRef}
      className="confirm-dialog"
    >
      <p id="confirm-dialog-message" className="dialog__message">{message}</p>
      {failure && <ErrorBanner message={failure} size="sm" />}
      <div className="dialog__actions">
        <button ref={cancelRef} onClick={onCancel} disabled={clicked} className="btn btn--ghost">Отмена</button>
        <button
          ref={confirmRef}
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

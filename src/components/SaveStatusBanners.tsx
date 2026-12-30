// Баннеры состояния автосохранения главы: ошибка записи и информационное уведомление
// (восстановленный черновик, конфликт правок между окнами, глава в корзине). Показываются над текстом редактора.
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { usePinnedToScreen } from '../lib/useKeyboardInset';

export function UnsavedBanner({ onRetry }: { onRetry: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePinnedToScreen(ref); // строка состояния под клавиатурой телефона: о сбое говорит только эта плашка
  return (
    <div ref={ref} className="save-banner save-banner--error" role="alert">
      <span>Изменения пока не отправлены. Повторим автоматически.</span>
      <button type="button" className="save-banner__btn" onClick={onRetry}>Повторить</button>
    </div>
  );
}

export function SaveNotice({
  message,
  action,
  onDismiss,
}: {
  message: string;
  action?: { label: string; to: string };
  onDismiss: () => void;
}) {
  return (
    <div className="save-banner save-banner--info" role="status">
      <span>{message}</span>
      <div className="save-banner__actions">
        {action && <Link to={action.to} className="save-banner__btn">{action.label}</Link>}
        <button type="button" className="save-banner__btn" onClick={onDismiss} aria-label="Закрыть уведомление">×</button>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { applySwUpdate, hasPendingSwUpdate, onSwUpdateAvailable } from '../lib/swRegister';

export function SwUpdateBanner() {
  const [visible, setVisible] = useState(hasPendingSwUpdate);

  useEffect(() => onSwUpdateAvailable(() => setVisible(true)), []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        bottom: 'calc(44px + env(safe-area-inset-bottom, 0px) + var(--cookie-banner-space, 0px))',
        right: 18,
        zIndex: 'calc(var(--z-system) + 5)',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 14px',
        borderRadius: 'var(--r-10)',
        background: 'var(--bg-deep)',
        border: '1px solid var(--border)',
        boxShadow: 'var(--shadow-pop)',
        font: '400 var(--fs-sm) var(--font-ui)',
        color: 'var(--ink)',
      }}
    >
      <span>Доступно обновление студии</span>
      <button
        type="button"
        className="btn btn--primary"
        onClick={applySwUpdate}
        style={{ padding: '4px 10px', fontSize: 'var(--fs-sm)' }}
      >
        Обновить
      </button>
      <button
        type="button"
        aria-label="Скрыть уведомление об обновлении"
        onClick={() => setVisible(false)}
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--ink-3)',
          cursor: 'pointer',
          padding: '2px 4px',
          fontSize: 'var(--fs-md)',
          lineHeight: 1,
        }}
      >
        ×
      </button>
    </div>
  );
}

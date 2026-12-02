import { useEffect, useState } from 'react';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { useOfflinePendingCount } from '../lib/offlineStore';
import { plural } from '../lib/i18n';

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  const pendingCount = useOfflinePendingCount();
  const [dismissed, setDismissed] = useState(false);

  // Показываем баннер заново при смене режима (онлайн ↔ офлайн) или появлении очереди синка.
  useEffect(() => {
    setDismissed(false);
  }, [isOnline]);

  if (isOnline && pendingCount === 0) return null;
  if (dismissed && !isOnline) return null;

  const isSyncing = isOnline && pendingCount > 0;
  const text = isSyncing
    ? `Синхронизация офлайн-правок (${pendingCount})…`
    : pendingCount > 0
      ? `Офлайн-режим · на устройстве (${pendingCount} ${plural(pendingCount, 'правка ждёт', 'правки ждут', 'правок ждут')} сети)`
      : 'Офлайн-режим · изменения сохраняются на устройстве';

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        bottom: 'calc(40px + env(safe-area-inset-bottom, 0px) + var(--cookie-banner-space, 0px))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 'calc(var(--z-system) + 6)',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        width: 'max-content',
        maxWidth: 'calc(100vw - 24px)',
        padding: '7px 14px',
        borderRadius: 'var(--r-4)',
        background: isSyncing ? 'var(--accent-2)' : 'var(--bg-deep)',
        border: isSyncing ? '1px solid transparent' : '1px solid var(--warn)',
        color: isSyncing ? 'var(--bg-deep)' : 'var(--ink)',
        boxShadow: 'var(--shadow-pop)',
        font: '500 var(--fs-sm)/1.35 var(--font-ui)',
        letterSpacing: '-0.01em',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 7,
          height: 7,
          borderRadius: '50%',
          flexShrink: 0,
          background: isSyncing ? 'var(--bg-deep)' : 'var(--warn)',
        }}
      />
      <span>{text}</span>
      {!isSyncing && (
        <button
          type="button"
          aria-label="Скрыть уведомление об офлайн-режиме"
          onClick={() => setDismissed(true)}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--ink-3)',
            cursor: 'pointer',
            padding: '0 2px',
            fontSize: 'var(--fs-lg)',
            lineHeight: 1,
            flexShrink: 0,
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}

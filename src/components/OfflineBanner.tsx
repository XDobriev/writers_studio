import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { OFFLINE_OUTBOX_EVENT, useOfflinePendingCount } from '../lib/offlineStore';
import { charactersMutations, timelineMutations } from '../lib/offlineAdapters';
import { usePlanLimitRejections, type RejectedCreate } from '../lib/planLimitRejections';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { ConfirmDialog } from './ConfirmDialog';
import { UpgradePrompt } from './UpgradePrompt';
import { plural } from '../lib/i18n';

const PILL = {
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
  boxSizing: 'border-box',
  padding: '7px 14px',
  borderRadius: 'var(--r-4)',
} as const;

function PlanLimitNotice({ item, more, onHide }: { item: RejectedCreate; more: number; onHide: () => void }) {
  const queryClient = useQueryClient();
  const { ownerPlan } = useBookEntitlements(item.bookId);
  const [dialog, setDialog] = useState<'delete' | 'upgrade' | null>(null);

  const isCharacter = item.kind === 'character_create';
  const name = isCharacter ? item.payload.name || 'Без имени' : item.payload.title || 'Без названия';
  const what = isCharacter ? `Персонаж «${name}» не отправлен` : `Событие «${name}» не отправлено`;
  const close = () => setDialog(null);

  const remove = async () => {
    await (isCharacter ? charactersMutations : timelineMutations)
      .remove({ queryClient, bookId: item.bookId }, item.entityId);
  };

  // Плашка уступает место диалогу: она лежит слоем выше и закрыла бы его на телефоне.
  if (dialog === 'delete') {
    return <ConfirmDialog open message={`Удалить «${name}»? Запись есть только на этом устройстве, вернуть её будет нельзя.`} onConfirm={remove} onCancel={close} />;
  }
  if (dialog === 'upgrade') {
    return (
      <UpgradePrompt
        open
        feature={isCharacter ? 'characters' : 'timeline'}
        ownerPlan={ownerPlan}
        onClose={close}
        onTrialActivated={() => { window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT)); }}
      />
    );
  }
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        ...PILL,
        flexWrap: 'wrap',
        justifyContent: 'center',
        background: 'var(--bg-deep)',
        border: '1px solid var(--warn)',
        color: 'var(--ink)',
        boxShadow: 'var(--shadow-pop)',
        font: '500 var(--fs-sm)/1.35 var(--font-ui)',
      }}
    >
      <span>{what}: лимит бесплатного тарифа{more > 0 ? ` · и ещё ${more}` : ''}</span>
      <button type="button" className="btn btn--ghost" onClick={() => setDialog('upgrade')}>Расширить лимит</button>
      <button type="button" className="btn btn--danger-ghost" onClick={() => setDialog('delete')}>Удалить</button>
      <button type="button" className="btn btn--ghost" aria-label="Скрыть уведомление" onClick={onHide}>×</button>
    </div>
  );
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  const pendingCount = useOfflinePendingCount();
  const rejected = usePlanLimitRejections();
  const [dismissed, setDismissed] = useState(false);
  const [hiddenId, setHiddenId] = useState<string | null>(null);

  // Показываем баннер заново при смене режима (онлайн ↔ офлайн) или появлении очереди синка.
  useEffect(() => {
    setDismissed(false);
  }, [isOnline]);

  // Отклонённое сервером не «синхронизируется»: вместо вечного статуса — причина и выход.
  const stuck = isOnline ? rejected[0] : undefined;
  if (stuck && stuck.id !== hiddenId) {
    return <PlanLimitNotice key={stuck.id} item={stuck} more={rejected.length - 1} onHide={() => setHiddenId(stuck.id)} />;
  }

  const sendingCount = pendingCount - rejected.length;
  if (isOnline && sendingCount <= 0) return null;
  if (dismissed && !isOnline) return null;

  const isSyncing = isOnline;
  const text = isSyncing
    ? `Синхронизация офлайн-правок (${sendingCount})…`
    : pendingCount > 0
      ? `Офлайн-режим · на устройстве (${pendingCount} ${plural(pendingCount, 'правка ждёт', 'правки ждут', 'правок ждут')} сети)`
      : 'Офлайн-режим · изменения сохраняются на устройстве';

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        ...PILL,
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

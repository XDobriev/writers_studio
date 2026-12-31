import { useLayoutEffect, useRef } from 'react';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { trapTab, useModalFocus } from '../lib/useModalFocus';
import { TimelineEventCard } from './TimelineEventCard';
import { TYPE_COLORS, type TimelineEvent, type TimelineEventPatch } from '../lib/timeline';
import type { Named } from './EventLinks';
import type { ChapterMeta } from '../lib/chapters';
import type { SeenText } from '../lib/longText';

export function EventDetailPanel({
  event,
  chapters,
  people,
  places,
  onUpdate,
  onDelete,
  onClose,
  onEdit,
  autoFocusTitle = false,
}: {
  event: TimelineEvent;
  chapters: ChapterMeta[];
  people: readonly Named[];
  places: readonly Named[];
  onUpdate: (patch: TimelineEventPatch, seen?: SeenText) => Promise<void> | void;
  onDelete: (shown: { title: string; description: string }) => void;
  onClose: () => void;
  onEdit?: () => void;
  /** Только что созданное событие: фокус сразу в название, а не на саму панель. */
  autoFocusTitle?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleFocusRef = useRef<HTMLElement | null>(null);
  const color = TYPE_COLORS[event.type];

  // Layout-эффект идёт раньше кадра, в котором useModalFocus переводит фокус: к этому моменту
  // поле названия карточки уже в DOM.
  useLayoutEffect(() => {
    titleFocusRef.current = autoFocusTitle
      ? panelRef.current?.querySelector<HTMLElement>('input[aria-label="Название события"]') ?? null
      : null;
  }, [autoFocusTitle]);

  useModalFocus(true, panelRef, titleFocusRef);

  // Через общий стек: подтверждение удаления поверх панели закрывается Escape отдельно.
  useEscapeToClose(true, onClose);

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden="true"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 'calc(var(--z-drawer) - 1)',
          background: 'oklch(0 0 0 / 0.22)',
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Детали события"
        tabIndex={-1}
        onKeyDown={(e) => trapTab(e)}
        style={{
          position: 'fixed',
          top: 0,
          right: 0,
          bottom: 0,
          width: 'min(380px, 100%)',
          background: 'var(--bg)',
          borderLeft: '1px solid var(--border-soft)',
          zIndex: 'var(--z-drawer)',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: 'var(--shadow-drawer-right)',
          outline: 'none',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '12px 18px',
            borderBottom: '1px solid var(--border-soft)',
            gap: 8,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              width: 10,
              height: 10,
              borderRadius: 3,
              background: color,
              flexShrink: 0,
            }}
          />
          <span style={{ font: '500 var(--fs-ui) var(--font-ui)', flex: 1 }}>Детали события</span>
          <button
            type="button"
            onClick={onClose}
            className="icon-close-btn tl-touch-target"
            title="Закрыть"
            aria-label="Закрыть панель"
            style={{ color: 'var(--ink-4)', padding: '4px 8px', fontSize: 'var(--fs-title)', lineHeight: 1 }}
          >
            ×
          </button>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: '20px 18px 20px 28px' }}>
          <TimelineEventCard
            event={event}
            chapters={chapters}
            people={people}
            places={places}
            onUpdate={onUpdate}
            onDelete={onDelete}
            onEdit={onEdit}
          />
        </div>
      </div>
    </>
  );
}

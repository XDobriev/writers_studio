import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { DemoCastContext } from '../lib/demoCast';
import { TYPE_GLYPHS, TYPE_LABELS } from '../lib/locations';
import type { LocationHoverState } from '../lib/useLocationHover';
import { mentionCardPosition } from '../lib/useMentionHover';

interface Props {
  state: LocationHoverState;
  bookId: string;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

/** Карточка места в тексте: название, тип, роль в сюжете и описание; ссылка ведёт на карту с выбранным местом. */
export function LocationHoverCard({ state, bookId, onMouseEnter, onMouseLeave }: Props) {
  const navigate = useNavigate();
  const demo = useContext(DemoCastContext);
  const { location, x, y } = state;
  const { left, top } = mentionCardPosition(x, y);
  const snippet = location.role || location.description;
  return createPortal(
    <div
      className="loc-card ym-hide-content"
      role="dialog"
      aria-label={`Место: ${location.name}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ position: 'fixed', left, top, zIndex: 'var(--z-popover)', animation: 'toast-in 0.15s var(--ease-out-quint) both' }}
    >
      <div className="loc-card__kind"><span aria-hidden="true">{TYPE_GLYPHS[location.type]}</span> {TYPE_LABELS[location.type]}</div>
      <div className="loc-card__name">{location.name}</div>
      {snippet && <p className="loc-card__text">{snippet}</p>}
      <button
        type="button"
        className="loc-card__open"
        onClick={() => {
          onMouseLeave();
          const path = `/books/${bookId}/map?loc=${location.id}`;
          if (demo) demo.openSection(path);
          else navigate(path);
        }}
      >
        Показать на карте →
      </button>
    </div>,
    document.body,
  );
}

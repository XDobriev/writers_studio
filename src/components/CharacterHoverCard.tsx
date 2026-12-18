import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import type { HoverState } from '../lib/useCharacterHover';
import { DemoCastContext } from '../lib/demoCast';
import { CharacterCard } from './CharacterCard';

function cardPosition(x: number, y: number): { left: number; top: number } {
  // Внешняя ширина: 256 контента + padding и рамка.
  const CARD_W = 286;
  const top = Math.max(8, y - 56);
  if (x + 14 + CARD_W <= window.innerWidth - 8) return { left: x + 14, top };
  if (x - 14 - CARD_W >= 8) return { left: x - 14 - CARD_W, top };
  // Узкий экран: сбоку места нет — ставим под именем в пределах экрана.
  return { left: Math.max(8, window.innerWidth - CARD_W - 8), top: y + 20 };
}

interface Props {
  state: HoverState;
  bookId: string;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export function CharacterHoverCard({ state, bookId, onMouseEnter, onMouseLeave }: Props) {
  const navigate = useNavigate();
  const demo = useContext(DemoCastContext);
  const { character, x, y } = state;
  const { left, top } = cardPosition(x, y);

  return createPortal(
    <CharacterCard
      character={character}
      onOpen={() => {
        if (!demo) { navigate(`/books/${bookId}/characters?char=${character.id}`); return; }
        // Карточка лежит выше окна диалога (--z-popover > --z-modal): сначала закрыть её.
        onMouseLeave();
        demo.openSection(`/books/${bookId}/characters?char=${character.id}`);
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        position: 'fixed',
        left,
        top,
        zIndex: 'var(--z-popover)',
        animation: 'toast-in 0.15s var(--ease-out-quint) both',
        pointerEvents: 'auto',
      }}
    />,
    document.body,
  );
}

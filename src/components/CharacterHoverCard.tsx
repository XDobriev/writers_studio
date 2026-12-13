import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { displayQuote } from '../lib/characters';
import type { HoverState } from '../lib/useCharacterHover';

const ROLE_LABELS: Record<string, string> = {
  protagonist: 'Протагонист',
  secondary: 'Второстепенный',
  minor: 'Эпизодический',
};

const AVATAR_HUES = [30, 145, 230, 90, 310];

function avatarColor(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) & 0x7fffffff;
  const hue = AVATAR_HUES[h % AVATAR_HUES.length];
  return {
    bg: `oklch(0.63 0.16 ${hue} / 0.18)`,
    // Цвет текста темы: тёмный оттенок на тёмной карточке не читался.
    text: 'var(--ink)',
  };
}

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
  const { character, x, y } = state;
  const { left, top } = cardPosition(x, y);
  const color = avatarColor(character.name);
  const initials = character.name
    .split(' ')
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const snippet = character.quote || character.personality?.slice(0, 90) || '';

  return createPortal(
    <div
      className="ym-hide-content"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        position: 'fixed',
        left,
        top,
        width: 256,
        zIndex: 'var(--z-popover)',
        background: 'var(--surface-2)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--r-10)',
        boxShadow: 'var(--shadow-pop)',
        padding: '12px 14px',
        animation: 'toast-in 0.15s var(--ease-out-quint) both',
        pointerEvents: 'auto',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: snippet ? 10 : 6 }}>
        {character.avatar_url ? (
          <img
            src={character.avatar_url}
            alt=""
            loading="lazy"
            decoding="async"
            style={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
          />
        ) : (
          <div
            style={{
              width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
              background: color.bg, color: color.text,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              font: '500 var(--fs-ui) var(--font-mono)',
            }}
          >
            {initials}
          </div>
        )}
        <div style={{ minWidth: 0 }}>
          <div style={{
            font: '600 var(--fs-md) var(--font-serif)',
            color: 'var(--ink)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}>
            {character.name}
          </div>
          <div style={{
            font: '500 var(--fs-label) var(--font-mono)',
            color: 'var(--ink-3)',
            letterSpacing: '0.1em',
            textTransform: 'uppercase',
            marginTop: 2,
          }}>
            {ROLE_LABELS[character.role] ?? character.role}
          </div>
        </div>
      </div>

      {snippet && (
        <div style={{
          fontStyle: character.quote ? 'italic' : 'normal',
          font: character.quote
            ? 'italic 12px var(--font-serif)'
            : '12px var(--font-ui)',
          color: 'var(--ink-3)',
          lineHeight: 1.5,
          marginBottom: 10,
          overflow: 'hidden',
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
        }}>
          {character.quote ? displayQuote(snippet) : snippet}
        </div>
      )}

      <button
        type="button"
        onClick={() => navigate(`/books/${bookId}/characters?char=${character.id}`)}
        style={{
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          font: '500 var(--fs-label) var(--font-mono)',
          color: 'var(--accent)',
          letterSpacing: '0.06em',
        }}
      >
        Открыть карточку →
      </button>
    </div>,
    document.body,
  );
}

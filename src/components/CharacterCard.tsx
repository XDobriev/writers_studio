import type { CSSProperties } from 'react';
import type { Character } from '../lib/characters';
import { displayQuote } from '../lib/displayQuote';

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

interface Props {
  character: Pick<Character, 'name' | 'role' | 'avatar_url' | 'quote' | 'personality'>;
  onOpen: () => void;
  /** Положение и анимация: их задаёт тот, кто показывает карточку. */
  style?: CSSProperties;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

export function CharacterCard({ character, onOpen, style, onMouseEnter, onMouseLeave }: Props) {
  const color = avatarColor(character.name);
  const initials = character.name
    .split(' ')
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const snippet = character.quote || character.personality?.slice(0, 90) || '';

  return (
    <div
      className="ym-hide-content"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        width: 256,
        background: 'var(--surface-2)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--r-10)',
        boxShadow: 'var(--shadow-pop)',
        padding: '12px 14px',
        ...style,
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
            font: '500 var(--fs-meta) var(--font-mono)',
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
        onClick={onOpen}
        style={{
          background: 'none',
          border: 'none',
          // Зона нажатия 25 px (WCAG 2.5.8: не меньше 24) без сдвига вёрстки: отступ гасит margin.
          padding: '6px 0',
          margin: '-6px 0',
          cursor: 'pointer',
          font: '500 var(--fs-meta) var(--font-mono)',
          // Карточка лежит на приподнятой поверхности: чистый accent даёт там 4.2:1, подмешанный ink — выше 4.5:1.
          color: 'color-mix(in oklch, var(--accent) 70%, var(--ink))',
          letterSpacing: '0.06em',
        }}
      >
        Открыть карточку →
      </button>
    </div>
  );
}

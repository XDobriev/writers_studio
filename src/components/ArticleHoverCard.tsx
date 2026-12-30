import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { DemoCastContext } from '../lib/demoCast';
import type { Article } from '../lib/encyclopedia';
import { mentionCardPosition, type MentionHoverState } from '../lib/useMentionHover';

interface Props {
  state: MentionHoverState<Article>;
  bookId: string;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

/** Карточка статьи энциклопедии в тексте главы: категория, название, начало описания, ссылка на статью. */
export function ArticleHoverCard({ state, bookId, onMouseEnter, onMouseLeave }: Props) {
  const navigate = useNavigate();
  const demo = useContext(DemoCastContext);
  const { item: article, x, y } = state;
  const { left, top } = mentionCardPosition(x, y);
  const title = article.title.trim() || article.aliases[0];
  return createPortal(
    <div
      className="loc-card ym-hide-content"
      role="dialog"
      aria-label={`Статья: ${title}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ position: 'fixed', left, top, zIndex: 'var(--z-popover)', animation: 'toast-in 0.15s var(--ease-out-quint) both' }}
    >
      {article.category && <div className="loc-card__kind">{article.category}</div>}
      <div className="loc-card__name">{title}</div>
      {article.body.trim() && <p className="loc-card__text">{article.body.trim()}</p>}
      <button
        type="button"
        className="loc-card__open"
        onClick={() => {
          onMouseLeave();
          const path = `/books/${bookId}/encyclopedia?article=${article.id}`;
          if (demo) demo.openSection(path);
          else navigate(path);
        }}
      >
        Открыть статью →
      </button>
    </div>,
    document.body,
  );
}

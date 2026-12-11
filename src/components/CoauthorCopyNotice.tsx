import { useState } from 'react';
import { Link, useMatch } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { listCoauthorCopies, markCopiesSeen, readSeenCopies } from '../lib/coauthorCopies';
import { QUERY_KEYS } from '../lib/queries';

/** Внутри книги: соавтор записал свой вариант поверх другого — где лежит прежний (D-18). */
export function CoauthorCopyNotice() {
  const bookId = useMatch('/books/:id/*')?.params.id;
  const userId = useAuth().user?.id;
  const { data = [] } = useQuery({
    queryKey: QUERY_KEYS.coauthorCopies(bookId ?? '', userId ?? ''),
    queryFn: () => listCoauthorCopies(bookId!, userId!),
    enabled: !!bookId && !!userId,
    staleTime: 60_000,
  });
  const [seen, setSeen] = useState(readSeenCopies);
  const unseen = bookId ? data.filter((c) => c.keys.some((key) => !seen.has(key))) : [];
  const copy = unseen[0];
  if (!copy) return null;
  const hide = () => setSeen(markCopiesSeen(copy.keys));

  return (
    <div
      role="status"
      aria-live="polite"
      // Название из рукописи не пишется Вебвизором.
      className="plan-limit-notice ym-hide-content"
      style={{
        position: 'fixed',
        // Выше нижних плашек OfflineBanner, чтобы не накрывать их.
        bottom: 'calc(96px + env(safe-area-inset-bottom, 0px) + var(--cookie-banner-space, 0px))',
        left: '50%',
        transform: 'translateX(-50%)',
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        width: 'max-content',
        maxWidth: 'calc(100vw - 24px)',
        boxSizing: 'border-box',
        padding: '7px 14px',
        borderRadius: 'var(--r-4)',
        background: 'var(--bg-deep)',
        border: '1px solid var(--warn)',
        color: 'var(--ink)',
        boxShadow: 'var(--shadow-pop)',
        font: '500 var(--fs-sm)/1.35 var(--font-ui)',
      }}
    >
      <span>{copy.message}{unseen.length > 1 ? ` Ещё копий: ${unseen.length - 1}.` : ''}</span>
      <Link className="btn btn--ghost" style={{ textDecoration: 'none' }} to={copy.to} onClick={hide}>
        {copy.action}
      </Link>
      <button type="button" className="btn btn--ghost" aria-label="Скрыть уведомление" onClick={hide}>×</button>
    </div>
  );
}

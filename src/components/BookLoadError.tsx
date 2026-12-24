import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { isBookNotFound, toUserMessage } from '../lib/errors';
import { BookNotFound } from './BookNotFound';

/** Раздел книги не загрузился и показать нечего: причина по-русски, повтор и путь назад. */
export function BookLoadError({ error, backTo, backLabel }: { error: unknown; backTo: string; backLabel: string }) {
  const queryClient = useQueryClient();
  // memo: toUserMessage отправляет незнакомую ошибку в Sentry, на каждый рендер это не нужно
  const message = useMemo(() => toUserMessage(error, 'Сервер не ответил. Попробуйте ещё раз.'), [error]);
  if (isBookNotFound(error)) return <BookNotFound />;

  return (
    <div className="as page-fill--center" role="alert" style={{ flexDirection: 'column', gap: 8, padding: 24, textAlign: 'center' }}>
      <span style={{ font: '500 var(--fs-md) var(--font-ui)', color: 'var(--ink)' }}>Ошибка загрузки</span>
      <span style={{ font: '400 var(--fs-ui)/1.5 var(--font-ui)', color: 'var(--ink-3)', maxWidth: 360 }}>{message}</span>
      <button
        type="button"
        className="btn btn--primary"
        style={{ marginTop: 12 }}
        onClick={() => void queryClient.refetchQueries({ type: 'active', predicate: q => q.state.status === 'error' })}
      >
        Повторить
      </button>
      <Link to={backTo} className="btn btn--ghost" style={{ textDecoration: 'none' }}>← {backLabel}</Link>
    </div>
  );
}

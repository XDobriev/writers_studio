import { Link } from 'react-router-dom';

/** Книгу удалили или у соавтора отозвали доступ: один экран для всех разделов книги. */
export function BookNotFound() {
  return (
    <div
      className="as"
      style={{
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg-deep)',
        userSelect: 'none',
      }}
    >
      <div style={{ font: '300 9rem/1 var(--font-serif)', color: 'var(--surface-3)', letterSpacing: '-0.04em', lineHeight: 1 }}>
        404
      </div>
      <div style={{ font: '400 1.125rem var(--font-serif)', color: 'var(--ink-2)', marginTop: 20 }}>
        Книга не найдена
      </div>
      <div style={{ font: '400 0.8125rem var(--font-ui)', color: 'var(--ink-4)', marginTop: 8, maxWidth: 300, textAlign: 'center', lineHeight: 1.5 }}>
        Книга удалена или у вас нет к ней доступа.
      </div>
      <Link to="/books" className="btn btn--primary" style={{ textDecoration: 'none', marginTop: 28 }}>
        ← К полке
      </Link>
    </div>
  );
}

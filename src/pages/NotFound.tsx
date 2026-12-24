import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { usePageMeta } from '../lib/usePageMeta';

export default function NotFound() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { session } = useAuth();
  const canGoBack = (window.history.state?.idx ?? 0) > 0;
  const homePath = session ? '/books' : '/';

  // nginx отвечает на такой адрес 404 (map $as_app_route). noindex — для адресов внутри известных разделов:
  // у /login/что-угодно код 200.
  usePageMeta({
    title: 'Страница не найдена — Авторская студия',
    description: 'Такой страницы нет.',
    path: pathname,
    noindex: true,
  });

  return (
    <div
      className="as"
      style={{
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 0,
        background: 'var(--bg-deep)',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          font: '300 9rem/1 var(--font-serif)',
          color: 'var(--ink-4)',
          letterSpacing: '-0.04em',
          lineHeight: 1,
        }}
      >
        404
      </div>

      <div
        style={{
          font: '400 1.125rem var(--font-serif)',
          color: 'var(--ink-2)',
          marginTop: 20,
        }}
      >
        Страница не найдена
      </div>

      <div
        style={{
          font: '400 0.8125rem var(--font-ui)',
          color: 'var(--ink-3)',
          marginTop: 8,
          maxWidth: 300,
          textAlign: 'center',
          lineHeight: 1.5,
        }}
      >
        Возможно, адрес изменился или такой страницы никогда не существовало.
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 28 }}>
        {canGoBack && (
          <button
            className="btn btn--ghost"
            style={{ height: 44 }}
            onClick={() => navigate(-1)}
          >
            ← Назад
          </button>
        )}
        <button
          className="btn btn--primary"
          style={{ height: 44 }}
          onClick={() => navigate(homePath, { replace: true })}
        >
          На главную
        </button>
      </div>
    </div>
  );
}

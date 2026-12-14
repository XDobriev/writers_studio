import { trapTab } from '../lib/useModalFocus';
import { useMemo, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';

function SessionExpiredOverlay({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div style={{
      position: 'fixed',
      inset: 0,
      zIndex: 'calc(var(--z-system) + 10)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16,
      background: 'var(--scrim)',
    }}
    // Клик мимо окна не должен уводить фокус на страницу под ним.
    onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault(); }}
    >
      {/* Не Dialog: закрыть окно можно только входом заново — без Esc и клика мимо. */}
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="session-expired-title"
        aria-describedby="session-expired-desc"
        onKeyDown={(e) => trapTab(e)}
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border-soft)',
          borderRadius: 'var(--r-3)',
          padding: '28px 32px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
          textAlign: 'center',
          maxWidth: 280,
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        <div id="session-expired-title" style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--ink)' }}>
          Сессия завершена
        </div>
        <div id="session-expired-desc" style={{ fontSize: 'var(--fs-ui)', color: 'var(--ink-3)', lineHeight: 1.55 }}>
          Время авторизации истекло. Войдите снова — ваши данные в сохранности.
        </div>
        <button className="btn" onClick={onDismiss} style={{ marginTop: 6 }} autoFocus>
          Войти снова
        </button>
      </div>
    </div>
  );
}

export function AuthGuard({ children }: { children: ReactNode }) {
  const { session, initializing, sessionExpired, clearSessionExpired } = useAuth();
  const location = useLocation();
  const invoice = location.pathname === '/payment-success' ? new URLSearchParams(location.search).get('InvId') : null;
  const from = invoice ? location.pathname + '?' + new URLSearchParams({ InvId: invoice }).toString() : location.pathname;
  // Один объект на адрес: <Navigate> повторяет переход при каждом новом state, а уходящая страница
  // остаётся смонтированной до конца анимации — выходил цикл replaceState (SecurityError в Safari).
  const redirectState = useMemo(() => ({ from }), [from]);

  // Показываем спиннер пока getSession() не завершился: session может быть null
  // из-за INITIAL_SESSION(null) от onAuthStateChange во время рефреша токена —
  // редиректить нельзя до получения окончательного ответа.
  if (initializing && !session) {
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)', fontSize: 'var(--fs-ui)' }}>
        Загрузка…
      </div>
    );
  }

  if (!session && !sessionExpired) {
    return <Navigate to="/login" state={redirectState} replace />;
  }

  return (
    <>
      {children}
      {sessionExpired && <SessionExpiredOverlay onDismiss={clearSessionExpired} />}
    </>
  );
}

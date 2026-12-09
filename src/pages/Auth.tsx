import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useResponsive } from '../lib/useResponsive';
import { usePostAuthRedirect } from '../lib/usePostAuthRedirect';
import { useTelegramAuth } from '../lib/useTelegramAuth';
import { usePageMeta } from '../lib/usePageMeta';
import { LogoMark } from '../components/LogoMark';
import { Icon } from '../components/Icon';
import { AuthForm } from '../components/AuthForm';
import { PendingCheckoutPanel } from '../components/PendingCheckoutPanel';
import { applyTheme, getStoredTheme, THEME_EVENT, type Theme } from '../lib/theme';

export default function Auth() {
  const [theme, setTheme] = useState<Theme>(getStoredTheme);
  const from = (useLocation().state as { from?: string } | null)?.from;
  const tgAuth = useTelegramAuth(from);
  const { redirectingToPay, pendingCheckout, confirmCheckout, cancelCheckout } = usePostAuthRedirect(tgAuth.busy);
  const { isMobile } = useResponsive();

  useEffect(() => {
    const handleThemeChange = (e: Event) => {
      const nextTheme = (e as CustomEvent<Theme>).detail ?? getStoredTheme();
      setTheme(nextTheme);
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'as-theme' && (e.newValue === 'light' || e.newValue === 'dark')) {
        setTheme(e.newValue);
      }
    };
    window.addEventListener(THEME_EVENT, handleThemeChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(THEME_EVENT, handleThemeChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyTheme(next);
  };
  usePageMeta({
    title: 'Вход — Авторская студия',
    description: 'Войдите или создайте аккаунт. Email, Telegram, ВКонтакте.',
    path: '/login',
    noindex: true,
  });

  if (redirectingToPay) {
    return (
      <div className="as" style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)' }}>
        <div style={{ textAlign: 'center' }}>
          <span className="btn-spinner" style={{ display: 'inline-block', marginBottom: 16 }} />
          <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)' }}>Переходим к оплате…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="as auth-page" style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1.05fr 1fr', gridTemplateRows: isMobile ? 'auto 1fr' : undefined, background: 'var(--bg)', position: 'relative' }}>
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={theme === 'dark' ? 'Переключить на светлую тему' : 'Переключить на тёмную тему'}
        title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
        className="tb-btn"
        style={{
          position: 'fixed',
          top: isMobile ? 'calc(16px + env(safe-area-inset-top, 0px))' : 24,
          right: isMobile ? 'calc(16px + env(safe-area-inset-right, 0px))' : 24,
          width: 36,
          height: 36,
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          color: 'var(--ink-2)',
          cursor: 'pointer',
          zIndex: 50,
          boxShadow: 'var(--shadow-pop)',
          transition: 'background var(--dur-hover), color var(--dur-hover)',
        }}
      >
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
      </button>

      <div style={{ position: 'relative', padding: isMobile ? '16px 24px' : 'clamp(36px, 4.5vw, 56px) clamp(28px, 4.5vw, 64px)', background: 'var(--bg-deep)', borderRight: isMobile ? 'none' : '1px solid var(--border-soft)', borderBottom: isMobile ? '1px solid var(--border-soft)' : 'none', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: isMobile ? 8 : 0 }}>
        <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', margin: '-10px 0', textDecoration: 'none' }}>
          <LogoMark size={20} />
          <span style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
        </Link>

        <div>
          {/* На телефоне только заголовок: иначе форма уезжает за первый экран */}
          {!isMobile && <div style={{ font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.2em', color: 'var(--accent)', textTransform: 'uppercase', marginBottom: 18 }}>Редактор для писателей · 2026</div>}
          <h1 style={{ font: `600 ${isMobile ? 'var(--fs-headline)' : 'clamp(36px, 3.8vw, 52px)'}/1.06 var(--font-serif)`, letterSpacing: '-0.02em', marginBottom: isMobile ? 0 : 24 }}>
            Здесь пишете{isMobile ? ' ' : <br />}<em style={{ fontStyle: 'italic', fontWeight: 500, color: 'var(--accent-2)' }}>только вы</em>.
          </h1>
          {!isMobile && (
            <p style={{ font: '400 var(--fs-title)/1.65 var(--font-serif)', color: 'var(--ink-2)', maxWidth: 480 }}>
              Рукопись, картотека персонажей, карта мира и хронология — в одном чистом редакторе. Без нейросети, которая дописывает за вас.
            </p>
          )}
        </div>

        {!isMobile && (
          <div style={{ paddingTop: 24, borderTop: '1px solid var(--border-soft)' }}>
            <p style={{ font: '400 var(--fs-lg)/1.6 var(--font-serif)', color: 'var(--ink-3)', fontStyle: 'italic', margin: 0 }}>
              «Писатель пишет, потому что не может не писать.»
            </p>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: isMobile ? '12px 24px 24px' : 'clamp(32px, 4vw, 48px)' }}>
        {pendingCheckout
          ? <PendingCheckoutPanel plan={pendingCheckout.plan} error={pendingCheckout.error} onConfirm={confirmCheckout} onCancel={cancelCheckout} />
          : <AuthForm telegramAuth={tgAuth} />}
      </div>
    </div>
  );
}

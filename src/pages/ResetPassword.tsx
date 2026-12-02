import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useErrorState } from '../lib/useErrorState';
import { supabase } from '../lib/supabase';
import { useAuth, translateAuthError } from '../lib/auth';
import { LogoMark } from '../components/LogoMark';
import { PasswordInput } from '../components/PasswordInput';
import { usePageMeta } from '../lib/usePageMeta';


type State = 'waiting' | 'ready' | 'busy' | 'done' | 'expired';

export default function ResetPassword() {
  usePageMeta({
    title: 'Сброс пароля — Авторская студия',
    description: 'Установка нового пароля для аккаунта Авторской студии.',
    path: '/reset-password',
    noindex: true,
  });
  const { updatePassword } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState<State>('waiting');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const { error: err, setError: setErr, clearError: clearErr } = useErrorState();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let isMounted = true;
    const searchParams = new URLSearchParams(window.location.search);
    const tokenHash = searchParams.get('token_hash');
    const type = (searchParams.get('type') || 'recovery') as 'recovery' | 'signup' | 'invite' | 'magiclink' | 'email_change';

    if (tokenHash) {
      supabase.auth.verifyOtp({ token_hash: tokenHash, type }).then(({ error }) => {
        if (!isMounted) return;
        if (error) {
          setState('expired');
        } else {
          if (timerRef.current) clearTimeout(timerRef.current);
          window.history.replaceState({}, '', window.location.pathname);
          setState('ready');
        }
      });
    }

    // Событие PASSWORD_RECOVERY может сработать до монтирования компонента —
    // в этом случае сессия уже установлена, просто переходим в ready.
    supabase.auth.getSession().then(({ data }) => {
      if (!isMounted) return;
      if (data.session) {
        if (timerRef.current) clearTimeout(timerRef.current);
        setState('ready');
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (!isMounted) return;
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') {
        if (timerRef.current) clearTimeout(timerRef.current);
        setState('ready');
      }
    });

    timerRef.current = setTimeout(() => {
      if (isMounted) {
        setState((s) => (s === 'waiting' ? 'expired' : s));
      }
    }, 12000);

    return () => {
      isMounted = false;
      sub.subscription.unsubscribe();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setErr('Пароли не совпадают.');
      return;
    }
    setState('busy');
    clearErr();
    const { error } = await updatePassword(password);
    if (error) {
      setErr(translateAuthError(error));
      setState('ready');
    } else {
      await supabase.auth.signOut();
      setState('done');
      timerRef.current = setTimeout(() => navigate('/login'), 2500);
    }
  };

  return (
    <div className="as" style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', padding: '0 24px' }}>
      <div style={{ width: '100%', maxWidth: 380 }}>
        <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', margin: '-10px 0 30px', textDecoration: 'none' }}>
          <LogoMark size={20} />
          <span style={{ font: '500 var(--fs-sm) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
        </Link>

        {state === 'waiting' && (
          <p style={{ font: '400 var(--fs-md) var(--font-ui)', color: 'var(--ink-3)' }}>Проверяем ссылку восстановления…</p>
        )}

        {state === 'expired' && (
          <>
            <h2 style={{ font: '600 var(--fs-headline) var(--font-serif)', letterSpacing: '-0.01em', marginBottom: 8 }}>Ссылка устарела.</h2>
            <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', marginBottom: 24, lineHeight: 1.6 }}>
              Ссылка для сброса пароля недействительна или срок её действия истёк. Запросите новую.
            </p>
            <button
              className="btn btn--primary"
              style={{ height: 42, fontSize: 'var(--fs-md)' }}
              onClick={() => navigate('/login')}
            >
              Запросить новую ссылку
            </button>
          </>
        )}

        {state === 'done' && (
          <>
            <h2 style={{ font: '600 var(--fs-headline) var(--font-serif)', letterSpacing: '-0.01em', marginBottom: 8 }}>Пароль изменён.</h2>
            <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', lineHeight: 1.6 }}>
              Используйте новый пароль при следующем входе. Перенаправляем…
            </p>
          </>
        )}

        {(state === 'ready' || state === 'busy') && (
          <form onSubmit={onSubmit}>
            <h2 style={{ font: '600 var(--fs-headline) var(--font-serif)', letterSpacing: '-0.01em', marginBottom: 6 }}>Новый пароль.</h2>
            <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', marginBottom: 24 }}>
              Придумайте пароль длиной не менее 6 символов.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
              <div>
                <label className="label" htmlFor="rp-password">Новый пароль</label>
                <PasswordInput
                  id="rp-password"
                  value={password}
                  onChange={setPassword}
                  autoComplete="new-password"
                  autoFocus
                  required
                  minLength={6}
                />
              </div>
              <div>
                <label className="label" htmlFor="rp-confirm">Повторите пароль</label>
                <PasswordInput
                  id="rp-confirm"
                  value={confirm}
                  onChange={setConfirm}
                  autoComplete="new-password"
                  required
                  minLength={6}
                />
              </div>
            </div>

            {err && (
              <div style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 'var(--r-6)', background: 'oklch(0.65 0.18 25 / 0.12)', color: 'var(--danger)', fontSize: 'var(--fs-sm)' }}>
                {err}
              </div>
            )}

            <button
              type="submit"
              disabled={state === 'busy'}
              className="btn btn--primary"
              style={{ width: '100%', height: 42, fontSize: 'var(--fs-md)', justifyContent: 'center', display: 'flex', alignItems: 'center', gap: 8 }}
            >
              {state === 'busy' && <span className="btn-spinner" />}
              {state === 'busy' ? 'Сохраняем…' : 'Сохранить пароль'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

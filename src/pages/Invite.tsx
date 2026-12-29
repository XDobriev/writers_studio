import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { acceptInvitation, CollaboratorError } from '../lib/collaborators';
import { QUERY_KEYS } from '../lib/queries';
import { useUserDisplay } from '../lib/useUserDisplay';

type State = 'idle' | 'busy' | 'invalid' | 'error';

/**
 * Принятие приглашения соавтора по ссылке /invite/<токен>. Только по кнопке: почтовые сканеры
 * открывают ссылки сами, а принятие должно быть действием человека.
 */
export default function Invite() {
  const { token = '' } = useParams<{ token: string }>();
  const { user, signOut, signingOut } = useAuth();
  const { displayName } = useUserDisplay();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const accept = async () => {
    setState('busy');
    setMessage(null);
    try {
      const bookId = await acceptInvitation(token);
      if (user) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.books(user.id) }),
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.myCollaborations(user.id) }),
        ]);
      }
      navigate(`/books/${bookId}`, { replace: true });
    } catch (e) {
      const invalid = e instanceof CollaboratorError && e.code === 'invalid_invitation';
      setState(invalid ? 'invalid' : 'error');
      setMessage(e instanceof Error ? e.message : null);
    }
  };

  // Книга появится в том аккаунте, под которым вошли: показываем его до нажатия и даём сменить.
  const mail = user?.email && !user.email.endsWith('.local') ? user.email : null;
  const account = mail && displayName && displayName !== mail ? `${displayName}, ${mail}` : mail ?? displayName;

  const text = {
    idle: 'Вас приглашают в книгу в Авторской студии как редактора: вы сможете писать и править главы, героев, хронологию и карту. После принятия книга появится в вашем списке.',
    busy: 'Принимаем приглашение…',
    invalid: message ?? 'Приглашение недействительно.',
    error: message ?? 'Не удалось принять приглашение.',
  }[state];

  return (
    <main className="as" style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24, textAlign: 'center', background: 'var(--bg-deep)' }}>
      <h1 style={{ margin: 0, font: '400 1.5rem var(--font-serif)', color: 'var(--ink)' }}>Приглашение в книгу</h1>
      <p role="status" style={{ margin: 0, maxWidth: 440, font: '400 var(--fs-ui) var(--font-ui)', lineHeight: 1.6, color: 'var(--ink-2)' }}>{text}</p>
      {account && (
        <p style={{ margin: 0, maxWidth: 440, font: '400 var(--fs-ui)/1.6 var(--font-ui)', color: 'var(--ink-2)', overflowWrap: 'anywhere' }}>
          Вы вошли как <b style={{ color: 'var(--ink)' }}>{account}</b>.{' '}
          {state === 'invalid' ? 'Попросите у автора новое приглашение.' : 'Книга появится в этом аккаунте.'}
        </p>
      )}
      {(state === 'idle' || state === 'busy' || state === 'error') && (
        <button className="btn btn--primary" onClick={() => void accept()} disabled={state === 'busy'}>
          {state === 'error' ? 'Повторить' : 'Принять приглашение'}
        </button>
      )}
      <button className="btn btn--ghost" onClick={() => void signOut()} disabled={signingOut || state === 'busy'}>Войти под другим аккаунтом</button>
      <Link to="/books" className="tap-area" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)', textDecoration: 'underline' }}>Мои книги</Link>
    </main>
  );
}

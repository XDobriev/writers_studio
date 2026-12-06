import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { unsubscribeMarketing } from '../lib/marketingConsent';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type State = 'idle' | 'busy' | 'done' | 'invalid' | 'error';

/** Отписка по ссылке из письма. Только по кнопке: почтовые сканеры открывают ссылки сами. */
export default function Unsubscribe() {
  const token = useSearchParams()[0].get('token') ?? '';
  const [state, setState] = useState<State>(UUID_RE.test(token) ? 'idle' : 'invalid');

  const unsubscribe = async () => {
    setState('busy');
    try {
      setState(await unsubscribeMarketing(token) ? 'done' : 'invalid');
    } catch {
      setState('error');
    }
  };

  const message = {
    idle: 'Отключить письма с советами и напоминаниями о книге? Письма об оплате и восстановлении пароля продолжат приходить.',
    busy: 'Отключаем…',
    done: 'Готово. Писем с советами и напоминаниями больше не будет.',
    invalid: 'Ссылка отписки недействительна. Отключить письма можно в настройках профиля.',
    error: 'Не получилось отписаться. Проверьте соединение и попробуйте ещё раз.',
  }[state];

  return (
    <main className="as" style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24, textAlign: 'center', background: 'var(--bg-deep)' }}>
      <h1 style={{ margin: 0, font: '400 1.5rem var(--font-serif)', color: 'var(--ink-1)' }}>Отписка от писем</h1>
      <p role="status" style={{ margin: 0, maxWidth: 420, font: '400 var(--fs-ui) var(--font-ui)', lineHeight: 1.6, color: 'var(--ink-2)' }}>{message}</p>
      {(state === 'idle' || state === 'busy' || state === 'error') && (
        <button className="btn btn--primary" onClick={() => void unsubscribe()} disabled={state === 'busy'}>Отписаться</button>
      )}
      <Link to="/" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)' }}>Авторская студия</Link>
    </main>
  );
}

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

type State = 'idle' | 'busy' | 'done' | 'invalid' | 'error';

/** Страница по ссылке из письма. Действие только по кнопке: почтовые сканеры открывают ссылки сами. */
export function TokenAction({ title, label, valid, run, messages, after }: {
  title: string;
  label: string;
  /** Токен в адресе похож на настоящий. */
  valid: boolean;
  /** false — ссылка не действует. */
  run: () => Promise<boolean>;
  messages: Record<State, string>;
  /** Что показать после успеха. */
  after?: ReactNode;
}) {
  const [state, setState] = useState<State>(valid ? 'idle' : 'invalid');

  const act = async () => {
    setState('busy');
    try {
      setState(await run() ? 'done' : 'invalid');
    } catch {
      setState('error');
    }
  };

  return (
    <main className="as" style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24, textAlign: 'center', background: 'var(--bg-deep)' }}>
      <h1 style={{ margin: 0, font: '400 1.5rem var(--font-serif)', color: 'var(--ink)' }}>{title}</h1>
      <p role="status" style={{ margin: 0, maxWidth: 420, font: '400 var(--fs-ui) var(--font-ui)', lineHeight: 1.6, color: 'var(--ink-2)' }}>{messages[state]}</p>
      {(state === 'idle' || state === 'busy' || state === 'error') && (
        <button className="btn btn--primary" onClick={() => void act()} disabled={state === 'busy'}>{label}</button>
      )}
      {state === 'done' && after}
      <Link to="/" className="tap-area" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)', textDecoration: 'underline' }}>Авторская студия</Link>
    </main>
  );
}

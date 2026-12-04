import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { ConsentCheckbox } from './ConsentCheckbox';
import { Dialog } from './Dialog';

const SESSION_KEY = 'as_exit_intent_shown';

export function ExitIntentPopup() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  // 38-ФЗ «О рекламе» и 152-ФЗ: без явного согласия адрес не отправляется.
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const inputRef = useRef<HTMLInputElement>(null);
  const shownRef = useRef(false);

  useEffect(() => {
    if (sessionStorage.getItem(SESSION_KEY)) return;
    if (window.matchMedia('(pointer: coarse)').matches) return;

    const armedAt = Date.now() + 4000;
    const onMouseOut = (e: MouseEvent) => {
      if (shownRef.current || Date.now() < armedAt) return;
      if (e.clientY > 0 || e.relatedTarget) return;
      shownRef.current = true;
      sessionStorage.setItem(SESSION_KEY, '1');
      setOpen(true);
      document.removeEventListener('mouseout', onMouseOut);
    };
    document.addEventListener('mouseout', onMouseOut);
    return () => document.removeEventListener('mouseout', onMouseOut);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = email.trim().toLowerCase();
    if (!val || !consent) return;
    setStatus('loading');
    const { error } = await supabase.from('waitlist').insert({ email: val });
    if (error && error.code !== '23505') {
      setStatus('error');
    } else {
      setStatus('done');
    }
  };

  return (
    <Dialog open={open} onClose={() => setOpen(false)} label="Подписка на письма для авторов" width={420} initialFocusRef={inputRef}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <h2 style={{ font: '600 var(--fs-headline)/1.2 var(--font-serif)', letterSpacing: '-0.015em', color: 'var(--ink)', margin: 0 }}>
            Прежде чем уйти — письма для авторов?
          </h2>
          <button onClick={() => setOpen(false)} aria-label="Закрыть" title="Закрыть" className="icon-close-btn" style={{ fontSize: 'var(--fs-xl)', flexShrink: 0 }}>×</button>
        </div>
        <p style={{ font: '400 var(--fs-md)/1.6 var(--font-serif)', color: 'var(--ink-2)', margin: 0 }}>
          Обновления и новые фичи — не чаще раза в месяц. Без рекламы.
        </p>
      </div>
      {status === 'done' ? (
        <p style={{ font: '500 var(--fs-md) var(--font-serif)', color: 'var(--ok)', margin: 0 }}>Готово — будем писать.</p>
      ) : (
        <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input
            ref={inputRef}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ваш@email.ru"
            className="input"
            aria-label="Адрес электронной почты"
            style={{ flex: 1, minWidth: 200, height: 44 }}
            disabled={status === 'loading'}
          />
          <button type="submit" className="btn btn--primary" style={{ height: 44, padding: '0 20px', fontSize: 'var(--fs-md)' }} disabled={status === 'loading' || !consent}>
            {status === 'loading' ? '…' : 'Подписаться'}
          </button>
          <div style={{ flexBasis: '100%' }}>
            <ConsentCheckbox checked={consent} onChange={setConsent}>
              Согласен получать письма Авторской студии и на обработку email по{' '}
              <a href="/privacy" target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>политике конфиденциальности</a>.
              Отписаться можно по ссылке в любом письме.
            </ConsentCheckbox>
          </div>
        </form>
      )}
      {status === 'error' && (
        <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--danger)', margin: 0 }}>Что-то пошло не так. Попробуйте ещё раз.</p>
      )}
    </Dialog>
  );
}

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { answerLetters, markLettersAnswered, needsContactEmail, requestContactEmail } from '../lib/marketingConsent';
import type { Profile } from '../lib/profiles';
import { QUERY_KEYS } from '../lib/queries';
import { useFocusIfLost, useHoldFocusWhileDisabled } from '../lib/useModalFocus';

/** Согласие на письма о книге: пустая галочка, а вошедшим через Telegram и VK ещё и почта с подтверждением. */
export function LettersForm({ initialEmail = '', submitLabel = 'Присылать', onDone, onEdit, children }: {
  initialEmail?: string;
  submitLabel?: string;
  onDone?: () => void;
  /** «Исправить адрес»: форма снова открыта. */
  onEdit?: () => void;
  /** Кнопка отказа рядом с основной. */
  children?: ReactNode;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const id = useId();
  const [email, setEmail] = useState(initialEmail);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: 'email' | 'agree' | 'form'; text: string } | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const withEmail = needsContactEmail(user);
  const done = useRef<HTMLParagraphElement>(null);

  // Нажатая кнопка исчезает вместе с формой: фокус переходит на ответ, его же прочитает программа чтения с экрана.
  useEffect(() => { if (sentTo !== null) done.current?.focus(); }, [sentTo]);

  // «Исправить адрес» возвращает форму вместо себя, а «Присылать» отключена, пока ответа нет.
  useFocusIfLost(sentTo === null, () => (sentTo === null ? document.getElementById(`${id}-email`) : null));
  const formRef = useRef<HTMLFormElement>(null);
  useHoldFocusWhileDisabled(sentTo === null, formRef);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || busy) return;
    const address = email.trim();
    if (withEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) {
      setError({ field: 'email', text: 'Укажите почту, например anna@mail.ru.' });
      document.getElementById(`${id}-email`)?.focus();
      return;
    }
    if (!agreed) {
      setError({ field: 'agree', text: 'Отметьте согласие, чтобы получать письма.' });
      document.getElementById(`${id}-agree`)?.focus();
      return;
    }
    setBusy(true); setError(null);
    try {
      if (withEmail) await requestContactEmail(address);
      else await answerLetters(true);
      markLettersAnswered(user.id);
      onDone?.();
      setSentTo(address);
      const now = new Date().toISOString();
      queryClient.setQueryData<Profile | null>(QUERY_KEYS.profile(user.id), (prev) => prev ? {
        ...prev,
        marketing_consent: true, offers_consent: true, marketing_consent_at: now, letters_answered_at: now,
        ...(withEmail && { contact_email_pending: address.toLowerCase() }),
      } : prev);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(user.id) });
    } catch (err) {
      setError({ field: 'form', text: withEmail && err instanceof Error ? err.message : 'Ответ не сохранился. Проверьте соединение и попробуйте ещё раз.' });
    } finally {
      setBusy(false);
    }
  };

  if (sentTo !== null) {
    return (
      <div className="letters-form">
        <p ref={done} tabIndex={-1} role="status" className="letters-form__done">
          {withEmail
            ? `Отправили письмо на ${sentTo}. Нажмите в нём «Подтвердить», и письма начнут приходить. Если его нет, проверьте «Спам».`
            : 'Письма включены. Отключить их можно в настройках или по ссылке в любом письме.'}
        </p>
        {withEmail && <button type="button" className="btn" onClick={() => { setSentTo(null); setAgreed(false); onEdit?.(); }}>Исправить адрес</button>}
      </div>
    );
  }

  const errorId = `${id}-error`;
  return (
    <form ref={formRef} className="letters-form" noValidate onSubmit={(e) => void submit(e)}>
      {withEmail && (
        <div>
          <label className="label" htmlFor={`${id}-email`}>Почта</label>
          <input
            id={`${id}-email`}
            className={`input${error?.field === 'email' ? ' input--err' : ''}`}
            type="email"
            autoComplete="email"
            inputMode="email"
            spellCheck={false}
            maxLength={254}
            value={email}
            aria-invalid={error?.field === 'email' || undefined}
            aria-describedby={error?.field === 'email' ? errorId : undefined}
            onChange={(e) => { setEmail(e.target.value); setError(null); }}
          />
        </div>
      )}
      <label className="letters-form__agree">
        <input
          id={`${id}-agree`}
          type="checkbox"
          checked={agreed}
          aria-describedby={error?.field === 'agree' ? errorId : undefined}
          onChange={(e) => { setAgreed(e.target.checked); setError(null); }}
        />
        <span>Согласен получать такие письма</span>
      </label>
      {error && <p id={errorId} role="alert" className="letters-form__error">{error.text}</p>}
      <div className="letters-form__actions">
        <button type="submit" className="btn" disabled={busy}>{busy ? 'Отправляем…' : submitLabel}</button>
        {children}
      </div>
    </form>
  );
}

/** О чём письма: одинаково в вопросе и в настройках, на этот текст человек и соглашается. */
export function LettersList() {
  return (
    <ul className="letters-form__list">
      <li>По воскресеньям: сколько слов написано за неделю.</li>
      <li>Напоминание, если неделю не заходили.</li>
      <li>Иногда: предложения по тарифам.</li>
    </ul>
  );
}

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { answerLetters, markLettersAnswered, needsContactEmail } from '../lib/marketingConsent';
import type { Profile } from '../lib/profiles';
import { QUERY_KEYS } from '../lib/queries';
import { useFocusIfLost } from '../lib/useModalFocus';
import { LettersForm, LettersList } from './LettersForm';

/** Письма о книге в настройках: переключатель, а у вошедших через Telegram и VK ещё и адрес для писем. */
export function SettingsLetters({ profile }: { profile: Profile | null | undefined }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [justSent, setJustSent] = useState(false);

  // «Сменить адрес» и «Не присылать» исчезают от нажатия: фокус — в поле почты или на заголовке раздела.
  const sectionRef = useRef<HTMLElement>(null);
  useFocusIfLost(changing, () => sectionRef.current?.querySelector<HTMLElement>(changing ? 'input[type="email"]' : 'h3'));
  useFocusIfLost(!!profile?.marketing_consent, () => (profile?.marketing_consent ? null : sectionRef.current?.querySelector('h3')));

  const answer = async (consent: boolean) => {
    if (!user) return;
    setSaving(true); setError(null);
    try {
      await answerLetters(consent);
      markLettersAnswered(user.id);
      queryClient.setQueryData<Profile | null>(QUERY_KEYS.profile(user.id), (prev) => prev ? {
        ...prev,
        marketing_consent: consent,
        offers_consent: consent,
        letters_answered_at: new Date().toISOString(),
        // Отказ стирает адрес и на сервере.
        ...(!consent && { contact_email: null, contact_email_pending: null }),
      } : prev);
      setChanging(false); setJustSent(false);
    } catch {
      setError('Не удалось сохранить. Проверьте соединение и попробуйте ещё раз.');
    } finally {
      setSaving(false);
    }
  };

  const errorText = error && <p role="alert" className="letters-form__error">{error}</p>;

  if (!needsContactEmail(user)) {
    // Согласие из формы регистрации дано на другой текст: о предложениях там не сказано.
    const agreedAtSignup = !!profile?.marketing_consent && profile.offers_consent === false;
    return (
      <div>
        <label className="letters-form__agree">
          <input
            type="checkbox"
            checked={profile?.marketing_consent ?? false}
            disabled={!profile || saving}
            onChange={(e) => void answer(e.target.checked)}
          />
          <span>
            {agreedAtSignup
              ? 'Письма с советами по работе со студией и напоминаниями о книге'
              : 'Письма о книге: итог недели по воскресеньям, напоминание, если неделю не заходили, и иногда предложения по тарифам'}
          </span>
        </label>
        {errorText}
      </div>
    );
  }

  if (!profile) return null;
  const { contact_email: address, contact_email_pending: pending } = profile;
  return (
    <section ref={sectionRef} className="letters-settings" aria-labelledby="settings-letters">
      <h3 id="settings-letters" tabIndex={-1} className="letters-settings__title">Письма о книге</h3>
      {address && <p className="letters-form__done">Приходят на {address}.</p>}
      {pending && !justSent && (
        <p className="letters-form__done">Ждём подтверждения: {pending}. Нажмите «Подтвердить» в письме, ссылка действует 7 дней.</p>
      )}
      {!address && !pending && <LettersList />}
      {(!address || changing) && (
        <LettersForm
          initialEmail={pending ?? ''}
          submitLabel={pending && !justSent ? 'Отправить ещё раз' : 'Присылать'}
          onDone={() => setJustSent(true)}
        />
      )}
      {errorText}
      {(address || pending || profile.marketing_consent) && (
        <div className="letters-form__actions">
          {address && !changing && <button type="button" className="btn" onClick={() => setChanging(true)}>Сменить адрес</button>}
          <button type="button" className="btn btn--ghost" disabled={saving} onClick={() => void answer(false)}>Не присылать письма</button>
        </div>
      )}
    </section>
  );
}

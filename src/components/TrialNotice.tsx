import { useEffect, useReducer, useRef, useState } from 'react';
import { useAuth } from '../lib/auth';
import { declineLetters, onLettersAnsweredElsewhere, shouldAskLetters } from '../lib/marketingConsent';
import { dismissTrialNotice, isTrialNoticeDismissed, trialNotice } from '../lib/proTrial';
import { useProfile } from '../lib/queries';
import type { Book } from '../lib/supabase';
import { Icon } from './Icon';
import { LettersForm, LettersList } from './LettersForm';
import { UpgradeModal } from './UpgradeModal';

/**
 * Проба Pro включилась или закончилась и один раз вопрос о письмах: карточка на полке и в обзоре книги, над рукописью
 * её нет. Если говорить о пробе нечего, вопрос приходит отдельной карточкой.
 */
export function TrialNotice({ books }: { books: readonly Book[] | undefined }) {
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);
  const [closed, setClosed] = useState<string | null>(null);
  const [letters, setLetters] = useState<'ask' | 'done' | 'edit' | 'closed'>('ask');
  const [plansOpen, setPlansOpen] = useState(false);
  const card = useRef<HTMLElement>(null);
  const [, recheck] = useReducer((n: number) => n + 1, 0);
  const userId = user?.id;
  useEffect(() => (userId ? onLettersAnsweredElsewhere(userId, recheck) : undefined), [userId]);

  if (!user) return null;
  const trial = trialNotice(profile);
  const notice = trial && closed !== trial.kind && !isTrialNoticeDismissed(user.id, trial.kind) ? trial : null;
  // После согласия профиль уже с ответом, но подтверждение и форма «Исправить адрес» должны остаться на экране.
  const withLetters = letters === 'done' || letters === 'edit' || (letters === 'ask' && shouldAskLetters(profile, books, user.id));
  if (!notice && !withLetters) return null;

  const asking = withLetters && letters === 'ask';
  // Крестик на вопросе — отказ от писем, и подпись говорит об этом прямо.
  const closeLabel = asking ? 'Закрыть и не получать письма' : notice ? 'Скрыть сообщение о пробной неделе' : 'Закрыть';
  const active = notice?.kind === 'active';
  const until = notice && new Date(notice.endsAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

  const decline = () => {
    if (letters === 'ask') declineLetters(user.id);
    setLetters('closed');
  };
  const close = () => {
    if (notice) { dismissTrialNotice(user.id, notice.kind); setClosed(notice.kind); }
    if (withLetters) decline();
  };

  return (
    <section ref={card} tabIndex={-1} className="trial-note" aria-labelledby={notice ? 'trial-note-title' : 'letters-title'}>
      <button
        type="button"
        className="trial-note__close"
        aria-label={closeLabel}
        title={asking ? closeLabel : undefined}
        onClick={close}
      >
        <Icon name="close" size={16} />
      </button>
      {notice && (
        <>
          <h2 id="trial-note-title" className="trial-note__title">
            {active ? `Pro включён до ${until}` : 'Пробная неделя Pro закончилась'}
          </h2>
          <p className="trial-note__text">
            {active
              ? 'Это бесплатная неделя, карта не нужна. Героев, событий и книг можно добавлять сколько угодно, а рукопись скачать в DOCX, EPUB, FB2 и PDF. Потом всё написанное останется, но добавлять новое сверх бесплатного лимита будет нельзя, а у каждой главы сохранятся 10 последних автокопий.'
              : 'Всё написанное на месте, его можно читать и править. Чтобы добавлять героев, события и книги сверх бесплатного лимита и скачивать рукопись в DOCX, EPUB, FB2 и PDF, нужен Pro.'}
          </p>
          {!active && <button type="button" className="btn" onClick={() => setPlansOpen(true)}>Посмотреть тарифы</button>}
        </>
      )}
      {withLetters && (
        <div className={notice ? 'trial-note__letters' : undefined}>
          <h2 id="letters-title" className="trial-note__title">
            {letters === 'ask' ? 'Присылать письма о вашей книге?' : 'Письма о вашей книге'}
          </h2>
          {letters !== 'done' && <LettersList />}
          <LettersForm onDone={() => setLetters('done')} onEdit={() => setLetters('edit')}>
            {letters === 'ask' && (
              <button type="button" className="btn btn--ghost" onClick={() => { decline(); card.current?.focus(); }}>Не нужно</button>
            )}
          </LettersForm>
        </div>
      )}
      {plansOpen && <UpgradeModal onClose={() => setPlansOpen(false)} />}
    </section>
  );
}
